/**
 * @file store.ts
 * @description Stores non-secret repository preferences, sync jobs, and durable remote file identities.
 * @author Gurkirat Singh
 * @license MIT
 */

import type { SQLiteDatabase } from "expo-sqlite";
import type { JobRecord } from "../jobs/contracts";
import type { SqliteStore } from "../storage/connection";
import {
  currentGeneration,
  requireCurrentGeneration,
  insertJob,
  json,
  mapCapture,
  mapJob,
  mapMessage,
  mapReport,
  mapSource,
  type CaptureRow,
  type JobRow,
  type MessageRow,
  type ReportRow,
  type SourceRow,
} from "../storage/stores/store-shared";
import {
  listValidationRounds,
  mapValidationRound,
} from "../storage/stores/validation-store";
import { BACKUP_ATTEMPTS, BACKUP_BATCH_ID } from "./config";
import type { BackupConnection, CaptureSyncState } from "./contracts";
import type { BackupSnapshot } from "./markdown";

type SnapshotRow = {
  capture_json: string;
  messages_json: string;
  validation_json?: string;
};
type SyncJob = Extract<JobRecord, { kind: "sync-capture" }>;

export async function readConnection(
  database: SQLiteDatabase,
): Promise<BackupConnection | null> {
  const row = await database.getFirstAsync<{ value_json: string }>(
    "SELECT value_json FROM backup_preferences WHERE id = 1",
  );
  return row ? (JSON.parse(row.value_json) as BackupConnection) : null;
}

export async function enqueueBackupBatch(
  database: SQLiteDatabase,
  connection: BackupConnection,
  reason: "backfill" | "manual-sync" = "manual-sync",
) {
  const latest = await database.getFirstAsync<JobRow>(
    `SELECT * FROM jobs WHERE capture_id = ? AND kind = 'sync-capture' ORDER BY revision DESC LIMIT 1`,
    [BACKUP_BATCH_ID],
  );
  if (
    latest?.status === "queued" &&
    (mapJob(latest) as SyncJob).payload.credentialVersion ===
      connection.credentialVersion
  )
    return;
  const revision = (latest?.revision ?? 0) + 1;
  const runAfter = new Date().toISOString();
  await insertJob(database, {
    captureId: BACKUP_BATCH_ID,
    generation: await currentGeneration(database),
    revision,
    requestId: `backup-batch:${revision}`,
    runAfter,
    maxAttempts: BACKUP_ATTEMPTS,
    payload: {
      kind: "sync-capture",
      credentialVersion: connection.credentialVersion,
      expectedReportRevision: 0,
      reason,
    },
  });
}

async function snapshot(
  database: SQLiteDatabase,
  row: SnapshotRow,
): Promise<BackupSnapshot> {
  const capture = mapCapture({
    ...(JSON.parse(row.capture_json) as CaptureRow),
    error_json: null,
  });
  const params = [
    capture.id,
    capture.activeReportRevision,
    capture.transcript?.revision ?? 0,
  ];
  const reports = (
    await database.getAllAsync<ReportRow>(
      `SELECT * FROM reports WHERE capture_id = ? AND revision <= ? AND transcript_revision = ?
      AND phase = 'final' ORDER BY revision`,
      params,
    )
  ).map(mapReport);
  const sources = (
    await database.getAllAsync<SourceRow>(
      `SELECT s.* FROM sources s JOIN reports r ON r.capture_id = s.capture_id AND r.revision = s.report_revision
     WHERE r.capture_id = ? AND r.revision <= ? AND r.transcript_revision = ?
      AND r.phase = 'final' ORDER BY r.revision, s.id`,
      params,
    )
  ).map(mapSource);
  const messages = (JSON.parse(row.messages_json) as MessageRow[]).map(
    (message) =>
      mapMessage({ ...message, proposal_json: null, error_json: null }),
  );
  const validationRounds =
    row.validation_json === undefined
      ? await listValidationRounds(database, capture.id)
      : (
          JSON.parse(row.validation_json) as Parameters<
            typeof mapValidationRound
          >[0][]
        ).map(mapValidationRound);
  return { capture, reports, sources, messages, validationRounds };
}

export class BackupStore {
  constructor(readonly store: SqliteStore) {}

  connection() {
    return this.store.read(readConnection);
  }

  setConnection(
    connection: BackupConnection,
    backfill: boolean,
    generation: number,
    sameTarget = false,
  ) {
    return this.store.write(async (database) => {
      await requireCurrentGeneration(database, generation);
      if (backfill && !sameTarget) await this.cancelJobs(database);
      if (sameTarget) {
        const now = new Date().toISOString();
        await database.runAsync(
          `UPDATE jobs SET status = 'queued', attempts = 0, run_after = ?, updated_at = ?,
             completed_at = NULL, last_error_json = NULL, lease_expires_at = NULL
           WHERE kind = 'sync-capture' AND status = 'failed'
             AND json_extract(payload_json, '$.credentialVersion') = ?
             AND json_extract(last_error_json, '$.code') = 'authentication-failed'`,
          [now, now, connection.credentialVersion],
        );
      }
      await database.runAsync(
        `INSERT INTO backup_preferences VALUES (1, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET repo_id = excluded.repo_id,
        credential_version = excluded.credential_version,
        include_discussion = excluded.include_discussion, value_json = excluded.value_json`,
        [
          connection.id,
          connection.credentialVersion,
          Number(connection.includeDiscussion),
          json(connection),
        ],
      );
      await enqueueBackupBatch(
        database,
        connection,
        backfill ? "backfill" : "manual-sync",
      );
    });
  }

  disconnect() {
    return this.store.write(async (database) => {
      await database.runAsync("DELETE FROM backup_preferences");
      await this.cancelJobs(database);
    });
  }

  private async cancelJobs(database: SQLiteDatabase) {
    const now = new Date().toISOString();
    await database.runAsync(
      `UPDATE jobs SET status = 'cancelled', last_error_json = NULL, completed_at = ?, updated_at = ?, lease_expires_at = NULL
       WHERE kind = 'sync-capture' AND status NOT IN ('succeeded', 'cancelled')`,
      [now, now],
    );
  }

  enqueueBatch() {
    return this.store.write(async (database) => {
      const connection = await readConnection(database);
      if (connection) await enqueueBackupBatch(database, connection);
    });
  }

  retry(jobId: string, credentialVersion: string) {
    return this.store.write(async (database) => {
      const now = new Date().toISOString();
      await database.runAsync(
        `UPDATE jobs SET status = 'queued', attempts = 0, last_error_json = NULL, lease_expires_at = NULL,
          completed_at = NULL, run_after = ?, updated_at = ?
         WHERE id = ? AND kind = 'sync-capture' AND status = 'failed'
           AND json_extract(payload_json, '$.credentialVersion') = ?
           AND generation = (SELECT generation FROM data_generation WHERE id = 1)`,
        [now, now, jobId, credentialVersion],
      );
    });
  }

  generation() {
    return this.store.read(currentGeneration);
  }

  async status(credentialVersion: string) {
    return this.store.read(async (database) => {
      const jobs = (
        await database.getAllAsync<JobRow>(
          `SELECT * FROM jobs WHERE kind = 'sync-capture'
         AND json_extract(payload_json, '$.credentialVersion') = ?
         AND generation = (SELECT generation FROM data_generation WHERE id = 1)
         AND status NOT IN ('cancelled', 'succeeded') ORDER BY created_at, revision`,
          [credentialVersion],
        )
      ).map(mapJob) as SyncJob[];
      const success = await database.getFirstAsync<{ completed_at: string }>(
        `SELECT MAX(completed_at) AS completed_at FROM jobs WHERE kind = 'sync-capture'
         AND json_extract(payload_json, '$.credentialVersion') = ? AND status = 'succeeded'`,
        [credentialVersion],
      );
      const titles = await database.getAllAsync<{
        id: string;
        title: string | null;
      }>(
        `SELECT id, title FROM captures WHERE id IN (SELECT capture_id FROM jobs WHERE kind = 'sync-capture'
          AND status = 'failed' AND json_extract(payload_json, '$.credentialVersion') = ?)`,
        [credentialVersion],
      );
      const count = await database.getFirstAsync<{ count: number }>(
        "SELECT COUNT(*) AS count FROM captures WHERE active_report_revision IS NOT NULL",
      );
      return {
        jobs,
        localIdeas: count?.count ?? 0,
        lastSync: success?.completed_at ?? null,
        titles: new Map(titles.map(({ id, title }) => [id, title])),
      };
    });
  }

  readJobSnapshot(jobId: string) {
    return this.store.readSnapshot(async (database) => {
      const row = await database.getFirstAsync<SnapshotRow>(
        "SELECT capture_json, messages_json, validation_json FROM backup_events WHERE job_id = ?",
        [jobId],
      );
      return row ? snapshot(database, row) : null;
    });
  }

  readVault() {
    return this.store.readSnapshot(async (database) => {
      const rows = await database.getAllAsync<SnapshotRow>(
        `SELECT * FROM backup_snapshots snapshot WHERE NOT EXISTS (
           SELECT 1 FROM jobs pending WHERE pending.capture_id = snapshot.id
             AND pending.kind = 'sync-capture' AND pending.status IN ('queued', 'running', 'retry-wait')
         ) ORDER BY id`,
      );
      const revisions = await database.getAllAsync<{
        capture_id: string;
        revision: number;
      }>(
        `SELECT capture_id, MAX(revision) AS revision FROM jobs WHERE kind = 'sync-capture' GROUP BY capture_id`,
      );
      const captures = [];
      for (const row of rows) captures.push(await snapshot(database, row));
      return {
        captures,
        revisions: new Map(
          revisions.map((row) => [row.capture_id, row.revision]),
        ),
      };
    });
  }

  paths(repoId: number) {
    return this.store.read(async (database) => {
      const rows = await database.getAllAsync<CaptureSyncState>(
        "SELECT * FROM capture_sync WHERE repo_id = ?",
        [repoId],
      );
      return new Map(rows.map((row) => [row.capture_id, row]));
    });
  }

  reservePath(repoId: number, id: string, path: string) {
    return this.store.write(async (database) => {
      // Reserve before remote IO so an interrupted upload still has a durable deletion path.
      await database.runAsync(
        `INSERT OR IGNORE INTO capture_sync (repo_id, capture_id, remote_path, created_at, deleted)
         VALUES (?, ?, ?, ?, NOT EXISTS (SELECT 1 FROM captures WHERE id = ?))`,
        [repoId, id, path, new Date().toISOString(), id],
      );
      return (await database.getFirstAsync<CaptureSyncState>(
        "SELECT * FROM capture_sync WHERE repo_id = ? AND capture_id = ?",
        [repoId, id],
      ))!;
    });
  }

  setAudioPath(repoId: number, id: string, path: string | null) {
    return this.store.write((database) =>
      database.runAsync(
        "UPDATE capture_sync SET audio_path = ? WHERE repo_id = ? AND capture_id = ?",
        [path, repoId, id],
      ),
    );
  }

  complete(repoId: number, state: CaptureSyncState) {
    return this.store.write(async (database) => {
      await database.runAsync(
        `UPDATE capture_sync SET blob_sha = ?, thread_sha = ?, audio_path = ?, audio_sha = ?, audio_fingerprint = ?,
          synced_report_revision = ?, synced_job_revision = ?, synced_at = ?, status = 'synced', last_error = NULL
         WHERE repo_id = ? AND capture_id = ?`,
        [
          state.blob_sha,
          state.thread_sha,
          state.audio_path,
          state.audio_sha,
          state.audio_fingerprint,
          state.synced_report_revision,
          state.synced_job_revision,
          new Date().toISOString(),
          repoId,
          state.capture_id,
        ],
      );
      const connection = await readConnection(database);
      if (connection?.id !== repoId) return;
      const now = new Date().toISOString();
      await database.runAsync(
        `UPDATE jobs SET status = 'cancelled', last_error_json = NULL, completed_at = ?, updated_at = ?
          WHERE kind = 'sync-capture' AND status = 'failed' AND capture_id = ? AND revision <= ?
            AND json_extract(payload_json, '$.credentialVersion') = ?`,
        [
          now,
          now,
          state.capture_id,
          state.synced_job_revision,
          connection.credentialVersion,
        ],
      );
    });
  }

  finishDeletion(repoId: number, id: string) {
    return this.store.write((database) =>
      database.runAsync(
        "DELETE FROM capture_sync WHERE repo_id = ? AND capture_id = ? AND deleted = 1",
        [repoId, id],
      ),
    );
  }

  failed(repoId: number, id: string, message: string) {
    return this.store.write((database) =>
      database.runAsync(
        "UPDATE capture_sync SET status = 'failed', last_error = ? WHERE repo_id = ? AND capture_id = ?",
        [message, repoId, id],
      ),
    );
  }
}
