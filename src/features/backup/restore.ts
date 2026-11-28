/**
 * @file restore.ts
 * @description Validates versioned GitHub backup files and restores ideas without replacing local captures.
 * @author Gurkirat Singh
 * @license MIT
 */

import type { AudioAsset } from "../domain/contracts";
import { DomainError, domainError } from "../domain/errors";
import type { SqliteStore } from "../storage/connection";
import {
  currentGeneration,
  json,
  requireCurrentGeneration,
  requireHttps,
  requireUtc,
  transcriptColumns,
} from "../storage/stores/store-shared";
import {
  insertValidationRound,
  validationSourceUrl,
} from "../storage/stores/validation-store";
import {
  VALIDATION_TEXT_LIMIT,
  evidenceOutcomes,
  validationDecisions,
  type ValidationRound,
} from "../validation/contracts";
import {
  audioPath,
  CAPTURE_BACKUP_ID,
  GITHUB_FILE_LIMIT,
  GIT_SHA,
  IDEA_PATH,
  threadPath,
} from "./config";
import type { BackupClientPort, BackupConnection } from "./contracts";
import { decodeText } from "./encoding";
import {
  matchesIdeaPath,
  readMetadata,
  type PortableIdea,
  type PortableMessage,
} from "./markdown";
import { readConnection } from "./store";

type Values = Record<string, unknown>;

function invalid(): never {
  throw domainError(
    "invalid-provider-output",
    "github-backup",
    "A Hmmmidea backup file contains invalid or unsupported data.",
  );
}

const record = (value: unknown): Values =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Values)
    : invalid();
const array = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : invalid();
const string = (value: unknown) =>
  typeof value === "string" ? value : invalid();
const nullable = (value: unknown) => (value === null ? null : string(value));
const integer = (value: unknown, minimum = 0) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= minimum
    ? value
    : invalid();
const revision = (value: unknown) =>
  value === null ? null : integer(value, 1);
const time = (value: unknown) => {
  const timestamp = string(value);
  try {
    requireUtc(timestamp);
  } catch {
    invalid();
  }
  return timestamp;
};
function oneOf<const T extends readonly string[]>(
  value: unknown,
  values: T,
): T[number] {
  return values.some((option) => value === option)
    ? (value as T[number])
    : invalid();
}

function transcript(value: unknown) {
  const entry = record(value);
  return {
    requestId: string(entry.requestId),
    phase: oneOf(entry.phase, ["final"]),
    revision: integer(entry.revision, 1),
    text: string(entry.text),
    languageTag: nullable(entry.languageTag),
    providerId: nullable(entry.providerId),
    createdAt: time(entry.createdAt),
    segments: array(entry.segments).map((value) => {
      const segment = record(value);
      const confidence = segment.confidence;
      if (
        confidence !== null &&
        (typeof confidence !== "number" || !Number.isFinite(confidence))
      )
        invalid();
      return {
        startMs: integer(segment.startMs),
        endMs: integer(segment.endMs),
        text: string(segment.text),
        confidence,
      };
    }),
  };
}

function parseAudio(value: unknown): PortableIdea["audio"] {
  if (value === null) return null;
  const entry = record(value);
  const container = string(entry.container);
  const mimeType = string(entry.mimeType);
  const byteLength = integer(entry.byteLength, 1);
  if (
    !/^[a-z0-9]{1,10}$/.test(container) ||
    !mimeType.startsWith("audio/") ||
    byteLength > GITHUB_FILE_LIMIT
  )
    invalid();
  return {
    container,
    mimeType,
    byteLength,
    sampleRateHz: integer(entry.sampleRateHz, 1),
    channelCount: integer(entry.channelCount, 1),
    bitRateBps: integer(entry.bitRateBps, 1),
    durationMs: integer(entry.durationMs, 1),
  };
}

const origins = ["ai-generated", "user-edited", "discussion-update"] as const;

function parseValidationRounds(value: unknown): ValidationRound[] {
  if (value === undefined) return [];
  const entries = array(value);
  const text = (value: unknown, required = true) => {
    const result = string(value).trim();
    if ((required && !result) || result.length > VALIDATION_TEXT_LIMIT)
      invalid();
    return result;
  };
  return entries.map((value, index) => {
    const entry = record(value);
    if (entry.round !== index + 1) invalid();
    const plan = record(entry.plan);
    const startedAt = time(entry.startedAt);
    const completedAt =
      entry.completedAt === null ? null : time(entry.completedAt);
    if (!completedAt && (index !== entries.length - 1 || entry.result !== null))
      invalid();
    let result: ValidationRound["result"] = null;
    if (completedAt) {
      const saved = record(entry.result);
      const outcome = oneOf(
        saved.outcome,
        Object.keys(evidenceOutcomes) as (keyof typeof evidenceOutcomes)[],
      );
      const decision = oneOf(
        saved.decision,
        Object.keys(
          validationDecisions,
        ) as (keyof typeof validationDecisions)[],
      );
      let sourceUrl = nullable(saved.sourceUrl);
      if (sourceUrl !== null) {
        try {
          sourceUrl = validationSourceUrl(sourceUrl);
        } catch {
          invalid();
        }
      }
      result = {
        observation: text(saved.observation),
        sourceUrl,
        outcome,
        decision,
        note: text(saved.note, decision === "revise"),
      };
    }
    return {
      round: index + 1,
      plan: {
        assumption: text(plan.assumption),
        check: text(plan.check),
        criteria: text(plan.criteria),
      },
      result,
      startedAt,
      completedAt,
    };
  });
}

function provenance(entry: Values, key: string) {
  const field = record(entry[key]);
  return {
    owner: oneOf(field.owner, ["provider", "user"]),
    origin: oneOf(field.origin, origins),
    sourceRevision: revision(field.sourceRevision),
    changedAt: time(field.changedAt),
  };
}

function parseIdea(value: unknown): PortableIdea {
  const entry = record(value);
  const idea = record(entry.capture);
  const id = string(idea.id);
  if (!CAPTURE_BACKUP_ID.test(id) || typeof idea.starred !== "boolean")
    invalid();
  const words = transcript(idea.transcript);
  const active = integer(idea.activeReportRevision, 1);
  const reports = array(entry.reports)
    .map((value) => {
      const report = record(value);
      const content = record(report.content);
      const fields = record(report.provenance);
      if (
        report.captureId !== id ||
        report.transcriptRevision !== words.revision
      )
        invalid();
      return {
        captureId: id,
        revision: integer(report.revision, 1),
        requestId: string(report.requestId),
        phase: oneOf(report.phase, ["final"]),
        origin: oneOf(report.origin, origins),
        supersedesRevision: revision(report.supersedesRevision),
        transcriptRevision: words.revision,
        providerId: nullable(report.providerId),
        model: nullable(report.model),
        createdAt: time(report.createdAt),
        content: {
          gist: string(content.gist),
          nextMove: string(content.nextMove),
          verdict: nullable(content.verdict),
          risks: array(content.risks).map(string),
          evidence: array(content.evidence).map((value) => {
            const item = record(value);
            return {
              id: string(item.id),
              text: string(item.text),
              sourceIds: array(item.sourceIds).map(string),
            };
          }),
        },
        provenance: {
          gist: provenance(fields, "gist"),
          evidence: provenance(fields, "evidence"),
          risks: provenance(fields, "risks"),
          nextMove: provenance(fields, "nextMove"),
          verdict: provenance(fields, "verdict"),
        },
      };
    })
    .sort((a, b) => a.revision - b.revision);
  const revisions = new Set(reports.map((report) => report.revision));
  if (!revisions.has(active) || revisions.size !== reports.length) invalid();
  const sources = array(entry.sources).map((value) => {
    const source = record(value);
    const reportRevision = integer(source.reportRevision, 1);
    if (source.captureId !== id || !revisions.has(reportRevision)) invalid();
    const url = string(source.url);
    const domain = string(source.domain);
    try {
      requireHttps({ url, domain });
    } catch {
      invalid();
    }
    return {
      id: string(source.id),
      captureId: id,
      reportRevision,
      url,
      domain,
      title: string(source.title),
      publishedAt:
        source.publishedAt === null ? null : time(source.publishedAt),
      accessedAt: time(source.accessedAt),
    };
  });
  return {
    capture: {
      id,
      title: nullable(idea.title),
      summary: nullable(idea.summary),
      kind: nullable(idea.kind),
      starred: idea.starred,
      transcript: words,
      activeReportRevision: active,
      durationMs: integer(idea.durationMs),
      createdAt: time(idea.createdAt),
      updatedAt: time(idea.updatedAt),
    },
    reports,
    sources,
    audio: parseAudio(entry.audio),
    validationRounds: parseValidationRounds(entry.validationRounds),
  };
}

function parseThread(value: unknown, id: string): PortableMessage[] {
  const entry = record(value);
  if (entry.id !== id) invalid();
  return array(entry.messages).map((value) => {
    const message = record(value);
    if (message.captureId !== id) invalid();
    return {
      id: string(message.id),
      captureId: id,
      role: oneOf(message.role, ["user", "assistant"]),
      status: oneOf(message.status, ["complete", "failed", "interrupted"]),
      content: string(message.content),
      clientRequestId: string(message.clientRequestId),
      replyToMessageId: nullable(message.replyToMessageId),
      reportRevision: revision(message.reportRevision),
      lastSequence: integer(message.lastSequence),
      createdAt: time(message.createdAt),
      updatedAt: time(message.updatedAt),
    };
  });
}

function parseFile<T>(content: string, parse: (decoded: string) => T): T {
  try {
    return parse(decodeText(content));
  } catch {
    return invalid();
  }
}

export type RestoreAudio = (
  id: string,
  metadata: Omit<AudioAsset, "uri">,
  content: string,
) => Promise<{ asset: AudioAsset; discard(): void }>;

export type RestoreSelection = Readonly<{ commit?: string; ideaId?: string }>;

export class BackupRestore {
  constructor(
    private readonly store: SqliteStore,
    private readonly restoreAudio: RestoreAudio,
  ) {}

  async restore(
    client: BackupClientPort,
    repo: BackupConnection,
    selection: RestoreSelection = {},
  ) {
    const { commit, ideaId } = selection;
    if (
      (commit && !GIT_SHA.test(commit)) ||
      (ideaId && !CAPTURE_BACKUP_ID.test(ideaId))
    )
      throw domainError(
        "invalid-url",
        "github-backup",
        "Enter a full Git commit SHA and a valid idea ID.",
      );
    const generation = await this.store.read(currentGeneration);
    const tree = await client.getTree(repo, commit || undefined);
    const result = { restored: 0, existing: 0, invalid: 0 };
    const candidates = [...tree.files].filter(([path]) =>
      ideaId ? matchesIdeaPath(path, ideaId) : IDEA_PATH.test(path),
    );
    for (const [path, sha] of candidates) {
      try {
        const text = await client.getBlob(repo, sha);
        const idea = parseFile(text, (markdown) => {
          const metadata = readMetadata(markdown, "idea");
          return metadata === null ? null : parseIdea(metadata);
        });
        if (!idea) continue;
        const sourceId = idea.capture.id;
        if (!matchesIdeaPath(path, sourceId)) invalid();
        if (ideaId && sourceId !== ideaId) continue;
        const targetId = await this.store.read(async (database) => {
          let candidate = sourceId;
          for (let copy = 1; ; copy += 1) {
            const state = await database.getFirstAsync<{
              present: number;
              deleted: number;
            }>(
              `SELECT EXISTS (SELECT 1 FROM captures WHERE id = ?) AS present,
                      EXISTS (SELECT 1 FROM deletion_tombstones
                        WHERE target_kind = 'capture' AND capture_id = ?) AS deleted`,
              [candidate, candidate],
            );
            if (state?.present) return null;
            if (!state?.deleted) return candidate;
            // Use a new local identity each time a recovered copy has also been deleted.
            const prefix = copy === 1 ? "restored-" : `restored-${copy}-`;
            candidate = prefix + sourceId.slice(0, 128 - prefix.length);
          }
        });
        if (!targetId) {
          result.existing++;
          continue;
        }
        const thread = tree.files.get(threadPath(sourceId));
        const messages = thread
          ? parseFile(await client.getBlob(repo, thread), (markdown) =>
              parseThread(readMetadata(markdown, "thread"), sourceId),
            )
          : [];
        const assetPath = idea.audio
          ? audioPath(sourceId, idea.audio.container)
          : null;
        const audio = assetPath ? tree.files.get(assetPath) : undefined;
        const file =
          idea.audio && audio
            ? await this.restoreAudio(
                targetId,
                idea.audio,
                await client.getBlob(repo, audio),
              )
            : null;
        let added = false;
        try {
          added = await this.insert(
            repo,
            generation,
            targetId,
            path,
            idea,
            messages,
            file?.asset ?? null,
            file ? assetPath : null,
            commit ? null : (audio ?? null),
            !commit,
          );
          if (added) result.restored++;
          else result.existing++;
        } finally {
          if (!added) file?.discard();
        }
      } catch (error) {
        if (
          !(error instanceof DomainError) ||
          error.detail.code !== "invalid-provider-output"
        )
          throw error;
        result.invalid++;
      }
    }
    return result;
  }

  private insert(
    repo: BackupConnection,
    generation: number,
    id: string,
    path: string,
    idea: PortableIdea,
    messages: readonly PortableMessage[],
    audio: AudioAsset | null,
    assetPath: string | null,
    audioSha: string | null,
    fromHead: boolean,
  ) {
    return this.store.write(async (database) => {
      await requireCurrentGeneration(database, generation);
      if (
        (await readConnection(database))?.credentialVersion !==
        repo.credentialVersion
      )
        throw domainError(
          "cancelled",
          "github-backup",
          "The GitHub backup connection changed during restore.",
        );
      if (
        await database.getFirstAsync("SELECT id FROM captures WHERE id = ?", [
          id,
        ])
      )
        return false;
      const capture = idea.capture;
      const transcript = capture.transcript!;
      const [words, phase, inputRevision, requestId] =
        transcriptColumns(transcript);
      await database.runAsync(
        `INSERT INTO captures (id, generation, title, summary, kind, status,
         transcript_json, transcript_text, transcript_phase, transcript_revision, transcript_request_id,
         audio_json, duration_ms, starred, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'naming', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          generation,
          capture.title,
          capture.summary,
          capture.kind,
          words,
          transcript.text,
          phase,
          inputRevision,
          requestId,
          audio ? json(audio) : null,
          capture.durationMs,
          Number(capture.starred),
          capture.createdAt,
          capture.updatedAt,
        ],
      );
      const revisions = new Set(idea.reports.map((report) => report.revision));
      for (const round of idea.validationRounds ?? [])
        await insertValidationRound(database, id, round);
      for (const report of idea.reports) {
        const parent = report.supersedesRevision;
        await database.runAsync(
          `INSERT INTO reports (capture_id, revision, request_id, phase, origin, supersedes_revision,
           transcript_revision, content_json, provenance_json, provider_id, model, created_at, generation)
           VALUES (?, ?, ?, 'final', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            report.revision,
            report.requestId,
            report.origin,
            parent && parent < report.revision && revisions.has(parent)
              ? parent
              : null,
            report.transcriptRevision,
            json(report.content),
            json(report.provenance),
            report.providerId,
            report.model,
            report.createdAt,
            generation,
          ],
        );
      }
      for (const source of idea.sources) {
        await database.runAsync(
          `INSERT INTO sources (capture_id, report_revision, id, title, url, domain, published_at, accessed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            source.reportRevision,
            source.id,
            source.title,
            source.url,
            source.domain,
            source.publishedAt,
            source.accessedAt,
          ],
        );
      }
      const users = new Set(
        messages
          .filter((message) => message.role === "user")
          .map((message) => message.id),
      );
      const messageId = (sourceId: string) =>
        id === capture.id ? sourceId : `github:${id}:${sourceId}`;
      for (const message of [...messages].sort(
        (a, b) =>
          Number(a.role === "assistant") - Number(b.role === "assistant"),
      )) {
        const reply = message.replyToMessageId;
        await database.runAsync(
          `INSERT INTO messages (id, capture_id, generation, role, content, status, client_request_id,
           reply_to_message_id, report_revision, last_sequence, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            messageId(message.id),
            id,
            generation,
            message.role,
            message.content,
            message.status,
            message.clientRequestId,
            reply && users.has(reply) ? messageId(reply) : null,
            message.reportRevision && revisions.has(message.reportRevision)
              ? message.reportRevision
              : null,
            message.lastSequence,
            message.createdAt,
            message.updatedAt,
          ],
        );
      }
      if (id === capture.id) {
        await database.runAsync(
          `INSERT INTO capture_sync (repo_id, capture_id, remote_path, created_at, audio_path, audio_sha)
           VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(repo_id, capture_id) DO UPDATE SET
             deleted = 0, synced_job_revision = 0, audio_path = COALESCE(excluded.audio_path, audio_path),
             audio_sha = COALESCE(excluded.audio_sha, audio_sha)`,
          [repo.id, id, path, capture.createdAt, assetPath, audioSha],
        );
      }
      await database.runAsync(
        "UPDATE captures SET status = 'ready', active_report_revision = ? WHERE id = ?",
        [capture.activeReportRevision, id],
      );
      // Importing a file from the current branch does not write it back or apply local content options to it.
      if (fromHead && id === capture.id) {
        await database.runAsync(
          `UPDATE jobs SET status = 'cancelled', completed_at = updated_at
           WHERE capture_id = ? AND kind = 'sync-capture' AND status = 'queued'
             AND generation = ?`,
          [id, generation],
        );
      }
      return true;
    });
  }
}
