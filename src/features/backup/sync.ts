/**
 * @file sync.ts
 * @description Replays durable backup events and reconciles the local vault against a private Git tree.
 * @author Gurkirat Singh
 * @license MIT
 */

import type { AudioAsset } from "../domain/contracts";
import { DomainError, domainError, normalizeError } from "../domain/errors";
import type { JobRecord } from "../jobs/contracts";
import {
  audioPath,
  BACKUP_BATCH_ID,
  CAPTURE_BACKUP_ID,
  GITHUB_FILE_LIMIT,
  threadPath,
} from "./config";
import type {
  BackupClientPort,
  BackupConnection,
  CaptureSyncState,
  RemoteChange,
  RemoteTree,
} from "./contracts";
import { decodeText, encodeText } from "./encoding";
import {
  ideaPath,
  matchesIdeaPath,
  readMetadata,
  renderIdea,
  renderThread,
  type BackupSnapshot,
} from "./markdown";
import type { BackupStore } from "./store";

export interface BackupAudioSource {
  fingerprint(asset: AudioAsset): Promise<string>;
  read(asset: AudioAsset): Promise<string>;
}

type SyncJob = Extract<JobRecord, { kind: "sync-capture" }>;

function conflict(cause: unknown) {
  return cause instanceof DomainError && cause.detail.code === "conflict";
}

export class BackupSynchronizer {
  constructor(
    private readonly store: BackupStore,
    private readonly audio: BackupAudioSource,
  ) {}

  async run(
    client: BackupClientPort,
    connection: BackupConnection,
    job: SyncJob,
  ) {
    // Check for a repo rename, transfer, replacement, or visibility change before sending idea content.
    const actual = await client.repository(connection);
    if (
      actual.id !== connection.id ||
      actual.defaultBranch !== connection.defaultBranch
    )
      throw domainError(
        "conflict",
        "github-backup",
        "The repository or default branch changed. Reconnect your backup.",
      );
    try {
      if (job.captureId === BACKUP_BATCH_ID) {
        await this.batch(client, connection);
      } else {
        await this.item(client, connection, job);
      }
    } catch (error) {
      if (job.captureId !== BACKUP_BATCH_ID)
        await this.store.failed(
          connection.id,
          job.captureId,
          normalizeError(error, "github-backup").message,
        );
      throw error;
    }
  }

  private async item(
    client: BackupClientPort,
    repo: BackupConnection,
    job: SyncJob,
  ) {
    const states = await this.store.paths(repo.id);
    const state = states.get(job.captureId);
    if (job.payload.reason === "delete") {
      if (!state?.deleted) return;
      const message = `delete: ${state.capture_id}`;
      await this.commit(client, repo, message, async (base) =>
        this.deletions(base, state),
      );
      await this.store.finishDeletion(repo.id, state.capture_id);
      return;
    }
    if (state?.deleted || (state?.synced_job_revision ?? 0) >= job.revision)
      return;
    const snapshot = await this.store.readJobSnapshot(job.id);
    if (!snapshot) return; // A local delete cancelled this event.
    // Existing locations are reused even after reconnecting on another device.
    const base = state ? null : await client.getTree(repo);
    const location =
      state ?? (await this.location(client, repo, snapshot, base!));
    if (location.deleted) return;
    const revision = snapshot.capture.activeReportRevision ?? 0;
    const message = `sync: ${snapshot.capture.id} r${revision}`;
    const files = this.markdownFiles(repo, snapshot, location);
    for (const [path, content] of files) {
      if (content === null) await client.deleteContents(repo, path, message);
    }
    const blob = await client.putContents(
      repo,
      location.remote_path,
      files.get(location.remote_path)!,
      message,
    );
    const thread = files.get(threadPath(job.captureId));
    const threadSha = thread
      ? await client.putContents(
          repo,
          threadPath(job.captureId),
          thread,
          message,
        )
      : null;
    let audioResult = this.noAudio(location);
    if (location.audio_path || (repo.includeAudio && snapshot.capture.audio)) {
      await this.commit(client, repo, message, async (current) => {
        const result = await this.prepareAudio(
          client,
          repo,
          snapshot,
          location,
          current,
          this.audioShas(states.values(), current),
        );
        audioResult = result.state;
        return result.changes;
      });
    }
    await this.store.complete(repo.id, {
      ...location,
      ...audioResult,
      blob_sha: blob,
      thread_sha: threadSha,
      synced_report_revision: revision,
      synced_job_revision: job.revision,
    });
  }

  private async batch(client: BackupClientPort, repo: BackupConnection) {
    const { captures, revisions } = await this.store.readVault();
    const states = await this.store.paths(repo.id);
    let completed: CaptureSyncState[] = [];
    await this.commit(client, repo, "Sync Hmmmidea vault", async (base) => {
      completed = [];
      const changes: RemoteChange[] = [];
      const audioShas = this.audioShas(states.values(), base);
      for (const state of states.values()) {
        if (!state.deleted) continue;
        changes.push(...this.deletions(base, state));
        completed.push(state);
      }
      for (const snapshot of captures) {
        const id = snapshot.capture.id;
        const state =
          states.get(id) ?? (await this.location(client, repo, snapshot, base));
        if (state.deleted) continue;
        const files = this.markdownFiles(repo, snapshot, state);
        const shas = new Map<string, string | null>();
        for (const [path, content] of files) {
          const existing = base.files.get(path) ?? null;
          const next =
            content === null
              ? null
              : existing && (await client.getBlob(repo, existing)) === content
                ? existing
                : await client.createBlob(repo, content);
          if (existing !== next) changes.push({ path, sha: next });
          shas.set(path, next);
        }
        const audio = await this.prepareAudio(
          client,
          repo,
          snapshot,
          state,
          base,
          audioShas,
        );
        changes.push(...audio.changes);
        completed.push({
          ...state,
          ...audio.state,
          blob_sha: shas.get(state.remote_path) ?? null,
          thread_sha: shas.get(threadPath(id)) ?? null,
          synced_report_revision: snapshot.capture.activeReportRevision ?? 0,
          synced_job_revision: revisions.get(id) ?? 0,
        });
      }
      return changes;
    });
    for (const state of completed) {
      if (state.deleted)
        await this.store.finishDeletion(repo.id, state.capture_id);
      else await this.store.complete(repo.id, state);
    }
  }

  private async commit(
    client: BackupClientPort,
    repo: BackupConnection,
    message: string,
    prepare: (base: RemoteTree) => Promise<RemoteChange[]> | RemoteChange[],
  ) {
    for (let attempt = 0; ; attempt++) {
      const base = await client.getTree(repo);
      const changes = await prepare(base);
      if (!changes.length) return;
      try {
        await client.batchCommit(repo, base, changes, message);
        return;
      } catch (error) {
        if (attempt || !conflict(error)) throw error;
      }
    }
  }

  private async location(
    client: BackupClientPort,
    repo: BackupConnection,
    snapshot: BackupSnapshot,
    base: RemoteTree,
  ) {
    const { capture } = snapshot;
    for (const [path, sha] of base.files) {
      if (!matchesIdeaPath(path, capture.id)) continue;
      const blob = await client.getBlob(repo, sha);
      try {
        const metadata = readMetadata(decodeText(blob), "idea") as {
          capture?: { id?: unknown };
        } | null;
        if (metadata?.capture?.id !== capture.id) continue;
      } catch {
        continue;
      }
      return this.store.reservePath(repo.id, capture.id, path);
    }
    const path = ideaPath(capture);
    if (base.files.has(path))
      throw domainError(
        "conflict",
        "github-backup",
        "Another file already uses this idea’s backup path.",
      );
    return this.store.reservePath(repo.id, capture.id, path);
  }

  private markdownFiles(
    repo: BackupConnection,
    snapshot: BackupSnapshot,
    location: CaptureSyncState,
  ) {
    const files = new Map<string, string | null>([
      [
        location.remote_path,
        encodeText(
          renderIdea(
            snapshot,
            repo.includeAudio || Boolean(location.audio_sha),
          ),
        ),
      ],
      [
        threadPath(snapshot.capture.id),
        repo.includeDiscussion && snapshot.messages.length
          ? encodeText(renderThread(snapshot.capture.id, snapshot.messages))
          : null,
      ],
    ]);
    return files;
  }

  private deletions(base: RemoteTree, state: CaptureSyncState): RemoteChange[] {
    return [
      state.remote_path,
      threadPath(state.capture_id),
      state.audio_path,
    ].flatMap((path) =>
      path && base.files.has(path) ? [{ path, sha: null }] : [],
    );
  }

  private noAudio(
    state: CaptureSyncState,
  ): Pick<CaptureSyncState, "audio_path" | "audio_sha" | "audio_fingerprint"> {
    return {
      audio_path: state.audio_path,
      audio_sha: null,
      audio_fingerprint: null,
    };
  }

  private audioShas(states: Iterable<CaptureSyncState>, base: RemoteTree) {
    const known = new Map<string, string>();
    for (const state of states) {
      if (
        state.audio_path &&
        state.audio_fingerprint &&
        state.audio_sha &&
        base.files.get(state.audio_path) === state.audio_sha
      ) {
        known.set(state.audio_fingerprint, state.audio_sha);
      }
    }
    return known;
  }

  private async prepareAudio(
    client: BackupClientPort,
    repo: BackupConnection,
    snapshot: BackupSnapshot,
    location: CaptureSyncState,
    base: RemoteTree,
    audioShas: Map<string, string>,
  ) {
    const changes: RemoteChange[] = [];
    const asset = snapshot.capture.audio;
    const oldPath = location.audio_path;
    if (!repo.includeAudio || !asset) {
      return {
        changes,
        state: {
          audio_path: oldPath,
          audio_sha: oldPath ? (base.files.get(oldPath) ?? null) : null,
          audio_fingerprint: location.audio_fingerprint,
        },
      };
    }
    if (
      !CAPTURE_BACKUP_ID.test(snapshot.capture.id) ||
      !/^[a-z0-9]{1,10}$/.test(asset.container)
    )
      throw domainError(
        "unsupported",
        "github-backup",
        "This idea has an unsupported audio format.",
      );
    if (asset.byteLength > GITHUB_FILE_LIMIT)
      throw domainError(
        "provider-rejected",
        "github-backup",
        "This recording exceeds GitHub’s 100 MiB file limit.",
      );
    const path = audioPath(snapshot.capture.id, asset.container);
    const previousSha = base.files.get(path) ?? null;
    const fingerprint = await this.audio.fingerprint(asset);
    if (oldPath !== path) {
      if (oldPath && base.files.has(oldPath))
        changes.push({ path: oldPath, sha: null });
      await this.store.setAudioPath(repo.id, snapshot.capture.id, path);
    }
    let sha = audioShas.get(fingerprint);
    if (!sha) {
      const content = await this.audio.read(asset);
      sha =
        previousSha && (await client.getBlob(repo, previousSha)) === content
          ? previousSha
          : await client.createBlob(repo, content);
      audioShas.set(fingerprint, sha);
    }
    if (sha !== previousSha) changes.push({ path, sha });
    return {
      changes,
      state: {
        audio_path: path,
        audio_sha: sha,
        audio_fingerprint: fingerprint,
      },
    };
  }
}
