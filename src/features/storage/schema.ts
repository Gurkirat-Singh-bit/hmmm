/**
 * @file schema.ts
 * @description Defines and migrates the SQLite schema from an empty local database.
 * @author Gurkirat Singh
 * @license MIT
 */

import type { SQLiteDatabase } from "expo-sqlite";
import { SCHEMA_VERSION } from "./config";
import { BACKUP_ATTEMPTS } from "../backup/config";

const jobsTable = (backup: boolean) => `
CREATE TABLE jobs (
  id TEXT PRIMARY KEY NOT NULL,
  capture_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('transcribe-capture', 'generate-report'${backup ? ", 'sync-capture'" : ""})),
  revision INTEGER NOT NULL CHECK (revision >= 1),
  request_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'retry-wait', 'succeeded', 'failed', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL CHECK (max_attempts > 0),
  run_after TEXT NOT NULL,
  lease_expires_at TEXT,
  last_error_json TEXT,
  payload_json TEXT NOT NULL,
  input_revision INTEGER NOT NULL CHECK (input_revision >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  ${backup ? "generation INTEGER NOT NULL DEFAULT 0," : ""}
  UNIQUE (capture_id, kind, revision)
  ${backup ? "" : ", FOREIGN KEY (capture_id) REFERENCES captures(id) ON DELETE CASCADE"}
);
`;

const jobIdentityTrigger = `CREATE TRIGGER job_identity_is_immutable
BEFORE UPDATE OF capture_id, kind, revision, request_id, payload_json, input_revision ON jobs
BEGIN
  SELECT RAISE(ABORT, 'job identity is immutable');
END;`;

const jobGenerationTriggers = `CREATE TRIGGER job_generation_is_current
BEFORE INSERT ON jobs
WHEN NEW.generation != (SELECT generation FROM data_generation WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'job belongs to a stale data generation');
END;

CREATE TRIGGER job_update_generation_is_current
BEFORE UPDATE ON jobs
WHEN OLD.generation != (SELECT generation FROM data_generation WHERE id = 1)
  OR NEW.generation != (SELECT generation FROM data_generation WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'job belongs to a stale data generation');
END;`;

const migration1 = `
CREATE TABLE recording_drafts (
  id TEXT PRIMARY KEY NOT NULL,
  capture_id TEXT NOT NULL UNIQUE,
  recovery_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('recording', 'paused', 'finalizing', 'failed')),
  audio_json TEXT,
  transcript_json TEXT,
  duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
  error_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE captures (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT,
  summary TEXT,
  kind TEXT,
  status TEXT NOT NULL CHECK (status IN ('queued', 'transcribing', 'naming', 'researching', 'ready', 'failed')),
  transcript_json TEXT,
  transcript_text TEXT,
  transcript_phase TEXT CHECK (transcript_phase IN ('provisional', 'final')),
  transcript_revision INTEGER,
  transcript_request_id TEXT,
  audio_json TEXT,
  duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
  starred INTEGER NOT NULL DEFAULT 0 CHECK (starred IN (0, 1)),
  active_report_revision INTEGER,
  error_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (transcript_json IS NULL AND transcript_text IS NULL AND transcript_phase IS NULL AND transcript_revision IS NULL AND transcript_request_id IS NULL)
    OR
    (transcript_json IS NOT NULL AND transcript_text IS NOT NULL AND transcript_phase IS NOT NULL AND transcript_revision >= 1 AND transcript_request_id IS NOT NULL)
  )
);

CREATE TRIGGER recording_draft_identity_is_immutable
BEFORE UPDATE OF capture_id, recovery_id ON recording_drafts
BEGIN
  SELECT RAISE(ABORT, 'recording draft identity is immutable');
END;

CREATE TABLE reports (
  capture_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  request_id TEXT NOT NULL,
  phase TEXT NOT NULL CHECK (phase IN ('provisional', 'final')),
  origin TEXT NOT NULL CHECK (origin IN ('ai-generated', 'user-edited', 'discussion-update')),
  supersedes_revision INTEGER,
  transcript_revision INTEGER NOT NULL CHECK (transcript_revision >= 1),
  content_json TEXT NOT NULL,
  provenance_json TEXT NOT NULL,
  provider_id TEXT,
  model TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (capture_id, revision),
  UNIQUE (capture_id, request_id),
  FOREIGN KEY (capture_id) REFERENCES captures(id) ON DELETE CASCADE,
  FOREIGN KEY (capture_id, supersedes_revision) REFERENCES reports(capture_id, revision)
);

CREATE TABLE sources (
  capture_id TEXT NOT NULL,
  report_revision INTEGER NOT NULL,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  domain TEXT NOT NULL,
  published_at TEXT,
  accessed_at TEXT NOT NULL,
  PRIMARY KEY (capture_id, report_revision, id),
  UNIQUE (capture_id, report_revision, url),
  FOREIGN KEY (capture_id, report_revision) REFERENCES reports(capture_id, revision) ON DELETE CASCADE
);

CREATE TABLE messages (
  id TEXT PRIMARY KEY NOT NULL,
  capture_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'streaming', 'complete', 'interrupted', 'failed')),
  client_request_id TEXT NOT NULL,
  reply_to_message_id TEXT,
  report_revision INTEGER,
  last_sequence INTEGER NOT NULL DEFAULT 0 CHECK (last_sequence >= 0),
  proposal_json TEXT,
  error_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (capture_id, client_request_id, role),
  FOREIGN KEY (capture_id) REFERENCES captures(id) ON DELETE CASCADE,
  FOREIGN KEY (reply_to_message_id) REFERENCES messages(id) ON DELETE CASCADE,
  FOREIGN KEY (capture_id, report_revision) REFERENCES reports(capture_id, revision)
);

CREATE UNIQUE INDEX one_assistant_per_user_message
  ON messages(capture_id, reply_to_message_id)
  WHERE role = 'assistant';

CREATE TABLE discussion_drafts (
  capture_id TEXT PRIMARY KEY NOT NULL,
  content TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (capture_id) REFERENCES captures(id) ON DELETE CASCADE
);

${jobsTable(false)}

CREATE INDEX runnable_jobs ON jobs(status, run_after, created_at);

CREATE TABLE preferences (
  id TEXT PRIMARY KEY NOT NULL CHECK (id = 'app'),
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE deletion_tombstones (
  operation_id TEXT PRIMARY KEY NOT NULL,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('capture', 'all-ideas', 'full-reset')),
  capture_id TEXT,
  secure_data TEXT NOT NULL CHECK (secure_data IN ('not-applicable', 'deleted', 'failed')),
  created_at TEXT NOT NULL,
  CHECK ((target_kind = 'capture' AND capture_id IS NOT NULL) OR (target_kind != 'capture' AND capture_id IS NULL))
);

CREATE TABLE cleanup_queue (
  id TEXT PRIMARY KEY NOT NULL,
  operation_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind = 'delete-audio'),
  uri TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'retry-wait', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  run_after TEXT NOT NULL,
  last_error_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (operation_id, uri),
  FOREIGN KEY (operation_id) REFERENCES deletion_tombstones(operation_id) ON DELETE CASCADE
);

CREATE INDEX runnable_cleanup ON cleanup_queue(status, run_after, created_at);

CREATE TRIGGER reports_are_immutable
BEFORE UPDATE ON reports
BEGIN
  SELECT RAISE(ABORT, 'immutable report revision');
END;

CREATE TRIGGER report_requires_matching_transcript
BEFORE INSERT ON reports
WHEN NOT EXISTS (
  SELECT 1 FROM captures
  WHERE id = NEW.capture_id
    AND transcript_phase = NEW.phase
    AND transcript_revision = NEW.transcript_revision
)
BEGIN
  SELECT RAISE(ABORT, 'report requires matching transcript');
END;

CREATE TRIGGER sources_are_immutable
BEFORE UPDATE ON sources
BEGIN
  SELECT RAISE(ABORT, 'immutable report source');
END;

CREATE TRIGGER source_insert_requires_https
BEFORE INSERT ON sources
WHEN lower(NEW.url) NOT LIKE 'https://%'
BEGIN
  SELECT RAISE(ABORT, 'source URL must use HTTPS');
END;

CREATE TRIGGER active_report_must_be_final
BEFORE UPDATE OF active_report_revision ON captures
WHEN NEW.active_report_revision IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM reports
    WHERE capture_id = NEW.id AND revision = NEW.active_report_revision AND phase = 'final'
  )
BEGIN
  SELECT RAISE(ABORT, 'active report must be final');
END;

CREATE TRIGGER new_capture_cannot_reference_report
BEFORE INSERT ON captures
WHEN NEW.active_report_revision IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'new capture cannot reference a report');
END;

CREATE TRIGGER ready_capture_requires_final_report
BEFORE UPDATE OF status, active_report_revision ON captures
WHEN NEW.status = 'ready'
  AND NOT EXISTS (
    SELECT 1 FROM reports
    WHERE capture_id = NEW.id AND revision = NEW.active_report_revision AND phase = 'final'
  )
BEGIN
  SELECT RAISE(ABORT, 'ready capture requires final report');
END;

CREATE TRIGGER new_capture_cannot_be_ready
BEFORE INSERT ON captures
WHEN NEW.status = 'ready'
BEGIN
  SELECT RAISE(ABORT, 'new capture cannot be ready');
END;

CREATE TRIGGER report_job_requires_final_transcript
BEFORE INSERT ON jobs
WHEN NEW.kind = 'generate-report'
  AND NOT EXISTS (
    SELECT 1 FROM captures
    WHERE id = NEW.capture_id
      AND transcript_phase = 'final'
      AND transcript_revision = NEW.input_revision
  )
BEGIN
  SELECT RAISE(ABORT, 'report job requires matching final transcript');
END;

${jobIdentityTrigger}

CREATE TRIGGER tombstoned_capture_cannot_return
BEFORE INSERT ON captures
WHEN EXISTS (
  SELECT 1 FROM deletion_tombstones
  WHERE target_kind = 'capture' AND capture_id = NEW.id
)
BEGIN
  SELECT RAISE(ABORT, 'capture is tombstoned');
END;
`;

const migration2 = `
DROP TRIGGER IF EXISTS report_requires_final_transcript;
DROP TRIGGER IF EXISTS report_requires_matching_transcript;

CREATE TRIGGER report_requires_matching_transcript
BEFORE INSERT ON reports
WHEN NOT EXISTS (
  SELECT 1 FROM captures
  WHERE id = NEW.capture_id
    AND transcript_phase = NEW.phase
    AND transcript_revision = NEW.transcript_revision
)
BEGIN
  SELECT RAISE(ABORT, 'report requires matching transcript');
END;
`;

const migration3 = `
DROP TRIGGER IF EXISTS report_job_requires_final_transcript;

CREATE TRIGGER report_job_requires_matching_transcript
BEFORE INSERT ON jobs
WHEN NEW.kind = 'generate-report'
  AND NOT EXISTS (
    SELECT 1 FROM captures
    WHERE id = NEW.capture_id
      AND transcript_revision = NEW.input_revision
  )
BEGIN
  SELECT RAISE(ABORT, 'report job requires matching transcript');
END;
`;

/**
 * A global generation changes only for all-ideas/full-reset. Every durable
 * capture-bound row carries the generation that created it. The generation
 * check is repeated in repository transactions so late provider work cannot
 * write into a capture recreated after a reset.
 */
const migration4 = `
CREATE TABLE IF NOT EXISTS data_generation (
  id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  generation INTEGER NOT NULL CHECK (generation >= 0)
);

INSERT OR IGNORE INTO data_generation (id, generation) VALUES (1, 0);

ALTER TABLE recording_drafts ADD COLUMN generation INTEGER NOT NULL DEFAULT 0;
ALTER TABLE captures ADD COLUMN generation INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reports ADD COLUMN generation INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN generation INTEGER NOT NULL DEFAULT 0;
ALTER TABLE discussion_drafts ADD COLUMN generation INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN generation INTEGER NOT NULL DEFAULT 0;
ALTER TABLE deletion_tombstones ADD COLUMN generation INTEGER NOT NULL DEFAULT 0;

CREATE TRIGGER recording_draft_generation_is_current
BEFORE INSERT ON recording_drafts
WHEN NEW.generation != (SELECT generation FROM data_generation WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'recording draft belongs to a stale data generation');
END;

CREATE TRIGGER recording_draft_update_generation_is_current
BEFORE UPDATE ON recording_drafts
WHEN OLD.generation != (SELECT generation FROM data_generation WHERE id = 1)
  OR NEW.generation != (SELECT generation FROM data_generation WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'recording draft belongs to a stale data generation');
END;

CREATE TRIGGER capture_generation_is_current
BEFORE INSERT ON captures
WHEN NEW.generation != (SELECT generation FROM data_generation WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'capture belongs to a stale data generation');
END;

CREATE TRIGGER capture_update_generation_is_current
BEFORE UPDATE ON captures
WHEN OLD.generation != (SELECT generation FROM data_generation WHERE id = 1)
  OR NEW.generation != (SELECT generation FROM data_generation WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'capture belongs to a stale data generation');
END;

CREATE TRIGGER report_generation_is_current
BEFORE INSERT ON reports
WHEN NEW.generation != (SELECT generation FROM data_generation WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'report belongs to a stale data generation');
END;

CREATE TRIGGER message_generation_is_current
BEFORE INSERT ON messages
WHEN NEW.generation != (SELECT generation FROM data_generation WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'message belongs to a stale data generation');
END;

CREATE TRIGGER message_update_generation_is_current
BEFORE UPDATE ON messages
WHEN OLD.generation != (SELECT generation FROM data_generation WHERE id = 1)
  OR NEW.generation != (SELECT generation FROM data_generation WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'message belongs to a stale data generation');
END;

CREATE TRIGGER discussion_draft_generation_is_current
BEFORE INSERT ON discussion_drafts
WHEN NEW.generation != (SELECT generation FROM data_generation WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'discussion draft belongs to a stale data generation');
END;

CREATE TRIGGER discussion_draft_update_generation_is_current
BEFORE UPDATE ON discussion_drafts
WHEN OLD.generation != (SELECT generation FROM data_generation WHERE id = 1)
  OR NEW.generation != (SELECT generation FROM data_generation WHERE id = 1)
BEGIN
  SELECT RAISE(ABORT, 'discussion draft belongs to a stale data generation');
END;

${jobGenerationTriggers}
`;

/** Captures are gone before a remote delete runs, so backup jobs and paths outlive them. */
function backupTrigger(
  name: string,
  event: string,
  id: string,
  reason: string,
  condition: string,
) {
  return `
CREATE TRIGGER ${name} AFTER ${event}
WHEN ${condition} AND EXISTS (SELECT 1 FROM backup_preferences)
BEGIN
  INSERT INTO jobs (id, capture_id, kind, revision, request_id, status, max_attempts,
    run_after, payload_json, input_revision, created_at, updated_at, generation)
  SELECT event_id, capture_id, 'sync-capture', revision, event_id, 'queued', ${BACKUP_ATTEMPTS},
    ts, json_object('kind', 'sync-capture', 'credentialVersion', credential_version,
      'expectedReportRevision', report_revision, 'reason', ${reason}),
    report_revision, ts, ts, generation
  FROM (
    SELECT 'backup:' || lower(hex(randomblob(16))) AS event_id,
      ${id} AS capture_id,
      COALESCE((SELECT MAX(revision) FROM jobs WHERE kind = 'sync-capture'
        AND capture_id = ${id}), 0) + 1 AS revision,
      credential_version,
      COALESCE((SELECT active_report_revision FROM captures WHERE id = ${id}), 0) AS report_revision,
      strftime('%Y-%m-%dT%H:%M:%fZ', 'now') AS ts,
      (SELECT generation FROM data_generation WHERE id = 1) AS generation
    FROM backup_preferences
  );
  INSERT INTO backup_events (job_id, capture_json, messages_json)
  SELECT (SELECT id FROM jobs WHERE capture_id = ${id} AND kind = 'sync-capture'
      ORDER BY revision DESC LIMIT 1),
    capture_json, messages_json FROM backup_snapshots WHERE id = ${id};
END;`;
}

const captureColumns = [
  "id",
  "generation",
  "title",
  "summary",
  "kind",
  "status",
  "transcript_json",
  "audio_json",
  "duration_ms",
  "starred",
  "active_report_revision",
  "created_at",
  "updated_at",
];
const messageColumns = [
  "id",
  "capture_id",
  "generation",
  "role",
  "content",
  "status",
  "client_request_id",
  "reply_to_message_id",
  "report_revision",
  "last_sequence",
  "created_at",
  "updated_at",
];
const jsonRow = (columns: readonly string[]) =>
  `json_object(${columns.map((column) => `'${column}', ${column}`).join(", ")})`;

const migration5 = `
DROP INDEX runnable_jobs;
ALTER TABLE jobs RENAME TO jobs_v4;
${jobsTable(true)}
INSERT INTO jobs SELECT * FROM jobs_v4;
DROP TABLE jobs_v4;
CREATE INDEX runnable_jobs ON jobs(status, run_after, created_at);
${jobIdentityTrigger}
${jobGenerationTriggers}
${migration3}
CREATE TRIGGER processing_job_requires_capture BEFORE INSERT ON jobs
WHEN NEW.kind != 'sync-capture'
  AND NOT EXISTS (SELECT 1 FROM captures WHERE id = NEW.capture_id AND generation = NEW.generation)
BEGIN
  SELECT RAISE(ABORT, 'processing job requires a capture');
END;

CREATE TABLE backup_preferences (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  repo_id INTEGER NOT NULL,
  credential_version TEXT NOT NULL,
  include_discussion INTEGER NOT NULL,
  value_json TEXT NOT NULL
);
CREATE TABLE capture_sync (
  repo_id INTEGER NOT NULL,
  capture_id TEXT NOT NULL,
  remote_path TEXT NOT NULL,
  blob_sha TEXT,
  thread_sha TEXT,
  audio_path TEXT,
  audio_sha TEXT,
  audio_fingerprint TEXT,
  synced_report_revision INTEGER NOT NULL DEFAULT 0,
  synced_job_revision INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  last_error TEXT,
  created_at TEXT NOT NULL,
  synced_at TEXT,
  deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (repo_id, capture_id),
  UNIQUE (repo_id, remote_path)
);
CREATE INDEX sync_by_capture ON capture_sync(capture_id);
CREATE TABLE backup_events (
  job_id TEXT PRIMARY KEY NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  capture_json TEXT NOT NULL,
  messages_json TEXT NOT NULL
);
CREATE VIEW backup_snapshots AS
SELECT captures.id, ${jsonRow(captureColumns)} AS capture_json,
  CASE WHEN (SELECT include_discussion FROM backup_preferences) = 1
  THEN (SELECT json_group_array(json(entry)) FROM (
    SELECT ${jsonRow(messageColumns)} AS entry FROM messages
    WHERE capture_id = captures.id AND status NOT IN ('queued', 'streaming') AND length(content) > 0
    ORDER BY created_at, role DESC, id
  )) ELSE '[]' END AS messages_json
FROM captures WHERE active_report_revision IS NOT NULL;

CREATE TRIGGER backup_capture_cleanup BEFORE DELETE ON captures
BEGIN
  UPDATE capture_sync SET deleted = 1 WHERE capture_id = OLD.id;
  UPDATE jobs SET status = 'cancelled', last_error_json = NULL, completed_at = updated_at, lease_expires_at = NULL
    WHERE capture_id = OLD.id AND kind = 'sync-capture' AND status NOT IN ('succeeded', 'cancelled');
  DELETE FROM backup_events WHERE job_id IN (SELECT id FROM jobs WHERE capture_id = OLD.id);
  DELETE FROM jobs WHERE capture_id = OLD.id AND kind != 'sync-capture';
END;
CREATE TRIGGER backup_event_cleanup AFTER UPDATE OF status ON jobs
WHEN NEW.kind = 'sync-capture' AND NEW.status IN ('succeeded', 'cancelled')
BEGIN
  DELETE FROM backup_events WHERE job_id = NEW.id;
END;
${backupTrigger(
  "backup_capture_change",
  "UPDATE OF active_report_revision, title, starred, audio_json ON captures",
  "NEW.id",
  `CASE WHEN OLD.active_report_revision IS NULL THEN 'capture-ready'
       WHEN OLD.active_report_revision IS NOT NEW.active_report_revision THEN 'report-updated'
       WHEN OLD.title IS NOT NEW.title OR OLD.starred IS NOT NEW.starred THEN 'star-toggle'
       ELSE 'audio-retained' END`,
  `NEW.active_report_revision IS NOT NULL AND (
      OLD.active_report_revision IS NOT NEW.active_report_revision OR
      OLD.title IS NOT NEW.title OR OLD.starred IS NOT NEW.starred OR
      (OLD.audio_json IS NOT NEW.audio_json AND
        (SELECT json_extract(value_json, '$.includeAudio') FROM backup_preferences) = 1))`,
)}
${backupTrigger(
  "backup_message_insert",
  "INSERT ON messages",
  "NEW.capture_id",
  "'discussion-append'",
  `NEW.status NOT IN ('queued', 'streaming') AND length(NEW.content) > 0
      AND (SELECT include_discussion FROM backup_preferences) = 1
      AND EXISTS (SELECT 1 FROM backup_snapshots WHERE id = NEW.capture_id)`,
)}
${backupTrigger(
  "backup_message_update",
  "UPDATE OF status, content ON messages",
  "NEW.capture_id",
  "'discussion-append'",
  `NEW.status NOT IN ('queued', 'streaming') AND length(NEW.content) > 0
      AND (OLD.content IS NOT NEW.content OR OLD.status IS NOT NEW.status)
      AND (SELECT include_discussion FROM backup_preferences) = 1
      AND EXISTS (SELECT 1 FROM backup_snapshots WHERE id = NEW.capture_id)`,
)}
${backupTrigger(
  "backup_capture_delete",
  "DELETE ON captures",
  "OLD.id",
  "'delete'",
  `EXISTS (SELECT 1 FROM capture_sync WHERE capture_id = OLD.id
      AND repo_id = (SELECT repo_id FROM backup_preferences))`,
)}
`;

const migration6 = `
CREATE TABLE validation_rounds (
  capture_id TEXT NOT NULL REFERENCES captures(id) ON DELETE CASCADE,
  round INTEGER NOT NULL CHECK (round > 0),
  plan_json TEXT NOT NULL,
  result_json TEXT,
  started_at TEXT NOT NULL,
  completed_at TEXT,
  PRIMARY KEY (capture_id, round),
  CHECK ((result_json IS NULL) = (completed_at IS NULL))
);
CREATE UNIQUE INDEX one_open_validation_round ON validation_rounds(capture_id) WHERE completed_at IS NULL;
ALTER TABLE backup_events ADD COLUMN validation_json TEXT NOT NULL DEFAULT '[]';
CREATE TRIGGER backup_event_validation AFTER INSERT ON backup_events
BEGIN
  UPDATE backup_events SET validation_json = (
    SELECT json_group_array(json(entry)) FROM (
      SELECT json_object('round', round, 'plan_json', plan_json, 'result_json', result_json,
        'started_at', started_at, 'completed_at', completed_at) AS entry
      FROM validation_rounds WHERE capture_id = json_extract(NEW.capture_json, '$.id')
      ORDER BY round
    )
  ) WHERE job_id = NEW.job_id;
END;
${backupTrigger(
  "backup_validation_start",
  "INSERT ON validation_rounds",
  "NEW.capture_id",
  "'validation-updated'",
  "EXISTS (SELECT 1 FROM backup_snapshots WHERE id = NEW.capture_id)",
)}
${backupTrigger(
  "backup_validation_finish",
  "UPDATE OF completed_at ON validation_rounds",
  "NEW.capture_id",
  "'validation-updated'",
  "EXISTS (SELECT 1 FROM backup_snapshots WHERE id = NEW.capture_id)",
)}
`;

const migrations = [
  migration1,
  migration2,
  migration3,
  migration4,
  migration5,
  migration6,
] as const;
export async function migrateDatabase(database: SQLiteDatabase) {
  await database.execAsync(
    "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;",
  );
  const row = await database.getFirstAsync<{ user_version: number }>(
    "PRAGMA user_version",
  );
  const currentVersion = row?.user_version ?? 0;
  if (currentVersion > SCHEMA_VERSION)
    throw new Error("Database schema is newer than this app.");

  for (
    let version = currentVersion + 1;
    version <= SCHEMA_VERSION;
    version += 1
  ) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrations[version - 1]);
      await database.execAsync(`PRAGMA user_version = ${version}`);
    });
  }
}
