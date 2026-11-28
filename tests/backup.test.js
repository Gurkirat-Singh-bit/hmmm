/**
 * @file backup.test.js
 * @description Verifies GitHub REST handling and drives the SQLite backup runner through sync, delete, and restore.
 * @author Gurkirat Singh
 * @license MIT
 */

import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { BACKUP_BATCH_ID, BACKUP_README } from "../src/features/backup/config";
import { decodeText, encodeText } from "../src/features/backup/encoding";
import { GitHubClient } from "../src/features/backup/github-client";
import { readMetadata } from "../src/features/backup/markdown";
import { BackupRestore } from "../src/features/backup/restore";
import { BackupStore } from "../src/features/backup/store";
import { BackupSynchronizer } from "../src/features/backup/sync";
import { ForegroundJobRunner } from "../src/features/jobs/runner";
import { migrateDatabase } from "../src/features/storage/schema";
import { domainError } from "../src/features/domain/errors";

const now = "2026-01-01T00:00:00.000Z";
const token = "test-protected-token";
const repo = {
  id: 100,
  owner: "example",
  name: "vault",
  defaultBranch: "main",
  username: "example",
  enabled: true,
  credentialVersion: "test-version",
  includeDiscussion: true,
  includeAudio: false,
};
const repoJson = {
  id: repo.id,
  owner: { login: repo.owner },
  name: repo.name,
  default_branch: "main",
  private: true,
};
const sha = (value) => new Bun.CryptoHasher("sha1").update(value).digest("hex");
const reply = (body, status = 200, headers) =>
  Response.json(body, { status, headers });

class GitHubFixture {
  blobs = new Map();
  trees = new Map();
  commits = new Map();
  writes = [];
  reads = [];
  conflictNextPut = false;
  conflictNextBatch = false;
  offline = false;
  head;

  constructor() {
    const readme = this.blob(encodeText(BACKUP_README));
    this.head = this.commit(
      this.tree(new Map([["README.md", readme]])),
      "initial",
      [],
    );
  }

  blob(content) {
    const id = sha(content);
    this.blobs.set(id, content);
    return id;
  }

  tree(files) {
    const id = sha(JSON.stringify([...files]));
    this.trees.set(id, new Map(files));
    return id;
  }

  commit(tree, message, parents) {
    const value = { tree, message, parents };
    const id = sha(JSON.stringify(value));
    this.commits.set(id, value);
    return id;
  }

  get files() {
    return this.trees.get(this.commits.get(this.head).tree);
  }

  snapshot(path) {
    return decodeText(this.blobs.get(this.files.get(path)));
  }

  fetch = async (input, options) => {
    if (this.offline) throw new Error(token);
    const url = new URL(input);
    expect(url.origin).toBe("https://api.github.com");
    expect(options.headers.Authorization).toBe(`Bearer ${token}`);
    expect(options.redirect).toBe("error");
    const method = options.method;
    const body = options.body ? JSON.parse(options.body) : undefined;
    if (url.pathname === "/user") return reply({ login: repo.username });
    if (url.pathname === "/user/repos")
      return method === "POST" ? reply(repoJson, 201) : reply([repoJson]);
    const path = url.pathname.replace("/repos/example/vault", "");
    if (!path) return reply(repoJson);
    if (path.startsWith("/contents/")) {
      const file = path.slice("/contents/".length);
      const current = this.files.get(file);
      if (method === "GET")
        return current
          ? reply({ sha: current })
          : reply({ message: token }, 404);
      if (this.conflictNextPut) {
        this.conflictNextPut = false;
        return reply({ message: token }, 409);
      }
      const files = new Map(this.files);
      if (body.sha !== current) return reply({ message: token }, 409);
      const next = body.content ? this.blob(body.content) : undefined;
      if (next) files.set(file, next);
      else files.delete(file);
      this.head = this.commit(this.tree(files), body.message, [this.head]);
      this.writes.push({ method, file, sha: next, message: body.message });
      return next
        ? reply({ content: { sha: next } })
        : new Response(null, { status: 204 });
    }
    if (path === "/git/ref/heads/main")
      return reply({ object: { sha: this.head } });
    if (path.startsWith("/git/commits/")) {
      const commit = this.commits.get(path.split("/").at(-1));
      return commit ? reply({ tree: { sha: commit.tree } }) : reply({}, 404);
    }
    if (path.startsWith("/git/trees/")) {
      const files = this.trees.get(path.split("/").at(-1));
      return reply({
        truncated: false,
        tree: [...files].map(([path, sha]) => ({
          path,
          sha,
          type: "blob",
          mode: "100644",
        })),
      });
    }
    if (path.startsWith("/git/blobs/")) {
      const id = path.split("/").at(-1);
      this.reads.push(id);
      return reply({ encoding: "base64", content: this.blobs.get(id) });
    }
    if (path === "/git/blobs" && method === "POST")
      return reply({ sha: this.blob(body.content) }, 201);
    if (path === "/git/trees" && method === "POST") {
      const files = new Map(this.trees.get(body.base_tree));
      for (const { path, sha } of body.tree) {
        if (sha) files.set(path, sha);
        else files.delete(path);
      }
      return reply({ sha: this.tree(files) }, 201);
    }
    if (path === "/git/commits" && method === "POST")
      return reply(
        { sha: this.commit(body.tree, body.message, body.parents) },
        201,
      );
    if (path === "/git/refs/heads/main" && method === "PATCH") {
      if (this.conflictNextBatch) {
        this.conflictNextBatch = false;
        const files = new Map(this.files);
        files.set("unrelated.txt", this.blob(encodeText("External edit")));
        this.head = this.commit(this.tree(files), "external commit", [
          this.head,
        ]);
        return reply({ message: token }, 422);
      }
      const commit = this.commits.get(body.sha);
      expect(body.force).toBe(false);
      expect(commit.parents).toEqual([this.head]);
      this.head = body.sha;
      this.writes.push({ method, message: commit.message });
      return reply({});
    }
    throw new Error(`Unexpected fixture request ${method} ${path}`);
  };
}

function sqlite() {
  const db = new Database(":memory:");
  const execAsync = async (sql) => {
    db.exec(sql);
  };
  const adapter = {
    execAsync,
    async runAsync(sql, params = []) {
      return db.query(sql).run(...params);
    },
    async getFirstAsync(sql, params = []) {
      return db.query(sql).get(...params) ?? null;
    },
    async getAllAsync(sql, params = []) {
      return db.query(sql).all(...params);
    },
    async withTransactionAsync(task) {
      db.exec("BEGIN");
      try {
        await task();
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  // The test uses the production serialized-store interface without Expo native modules.
  let tail = Promise.resolve();
  const schedule = (task) => {
    const result = tail.then(task);
    tail = result.catch(() => undefined);
    return result;
  };
  const store = {
    read: (task) => schedule(() => task(adapter)),
    write: (task) =>
      schedule(async () => {
        let result;
        await adapter.withTransactionAsync(async () => {
          result = await task(adapter);
        });
        return result;
      }),
  };
  store.readSnapshot = store.write;
  return { db, adapter, store };
}

function seedCapture(db, id) {
  const transcript = {
    requestId: `${id}-transcript`,
    phase: "final",
    revision: 1,
    text: "Keep the original words 🙂",
    languageTag: "en",
    segments: [],
    providerId: null,
    createdAt: now,
  };
  const audio = {
    uri: "file:///private/recording.wav",
    container: "wav",
    mimeType: "audio/wav",
    sampleRateHz: 16000,
    channelCount: 1,
    bitRateBps: 256000,
    durationMs: 1000,
    byteLength: 4,
  };
  db.query(
    `INSERT INTO captures (id, status, transcript_json, transcript_text, transcript_phase, transcript_revision, transcript_request_id, audio_json, duration_ms, created_at, updated_at)
    VALUES (?, 'naming', ?, ?, 'final', 1, ?, ?, 1000, ?, ?)`,
  ).run(
    id,
    JSON.stringify(transcript),
    transcript.text,
    transcript.requestId,
    JSON.stringify(audio),
    now,
    now,
  );
  appendReport(db, id, 1, "First report");
  db.query(
    "UPDATE captures SET title = 'A real idea', status = 'ready', active_report_revision = 1 WHERE id = ?",
  ).run(id);
}

function appendReport(db, id, revision, gist) {
  const content = {
    gist,
    evidence: [
      { id: "example", text: "Source example", sourceIds: ["source"] },
    ],
    nextMove: "Ship it",
    risks: [],
    verdict: null,
  };
  const provenance = Object.fromEntries(
    ["gist", "evidence", "nextMove", "risks", "verdict"].map((field) => [
      field,
      {
        owner: field === "gist" && revision > 1 ? "user" : "provider",
        origin: revision > 1 ? "user-edited" : "ai-generated",
        sourceRevision: null,
        changedAt: now,
      },
    ]),
  );
  db.query(
    `INSERT INTO reports (capture_id, revision, request_id, phase, origin, supersedes_revision, transcript_revision, content_json, provenance_json, created_at)
    VALUES (?, ?, ?, 'final', ?, ?, 1, ?, ?, ?)`,
  ).run(
    id,
    revision,
    `${id}-report-${revision}`,
    revision > 1 ? "user-edited" : "ai-generated",
    revision > 1 ? revision - 1 : null,
    JSON.stringify(content),
    JSON.stringify(provenance),
    now,
  );
  db.query(
    `INSERT INTO sources (capture_id, report_revision, id, title, url, domain, accessed_at)
    VALUES (?, ?, 'source', 'Evidence', 'https://example.com/evidence', 'example.com', ?)`,
  ).run(id, revision, now);
}

async function drain(jobs, handler, backup, fakeNow) {
  const runner = new ForegroundJobRunner({
    repository: jobs,
    handlers: [handler],
    lane: "backup",
    now: () => new Date(fakeNow),
    idlePollMs: 15,
  });
  runner.start();
  try {
    // Wait for the runner to become idle, then inspect its durable state.
    for (let attempt = 0; attempt < 100; attempt++) {
      await Bun.sleep(10);
      const status = await backup.status(repo.credentialVersion);
      const waitingForNetwork = status.jobs.some(
        (job) =>
          job.status === "retry-wait" &&
          job.runAfter > fakeNow &&
          ["offline", "rate-limited"].includes(job.lastError?.code),
      );
      if (
        waitingForNetwork ||
        status.jobs.every(
          (job) => job.status === "failed" || job.runAfter > fakeNow,
        )
      )
        return status;
    }
    throw new Error("The backup runner did not reach idle.");
  } finally {
    await runner.stop();
  }
}

test("GitHub verification checks privacy and write access and errors redact credentials", async () => {
  const fixture = new GitHubFixture();
  const client = new GitHubClient(token, fixture.fetch);
  expect(await client.verifyToken()).toBe("example");
  expect(await client.listRepos()).toEqual([
    { id: repo.id, owner: repo.owner, name: repo.name, defaultBranch: "main" },
  ]);
  await client.verifyRepository(repo);
  expect(fixture.writes).toHaveLength(0);
  for (const [status, code] of [
    [401, "authentication-failed"],
    [403, "authentication-failed"],
    [422, "provider-rejected"],
    [429, "rate-limited"],
  ]) {
    const broken = new GitHubClient(token, async () =>
      reply({ message: token }, status, { "x-ratelimit-reset": "2000000000" }),
    );
    try {
      await broken.verifyToken();
      throw new Error("Expected verification failure");
    } catch (error) {
      expect(error.detail.code).toBe(code);
      expect(JSON.stringify(error)).not.toContain(token);
      if (status === 429)
        expect(error.detail.retryAt).toBe("2033-05-18T03:33:20.000Z");
    }
  }
  const readOnly = new GitHubClient(token, async (input, options) =>
    options.method === "POST"
      ? reply({ message: token }, 403)
      : fixture.fetch(input, options),
  );
  await expect(readOnly.verifyRepository(repo)).rejects.toThrow(
    "GitHub denied access",
  );
  const publicRepo = new GitHubClient(token, async () =>
    reply({ ...repoJson, private: false }),
  );
  await expect(publicRepo.repository(repo)).rejects.toThrow("Choose a private");
});

test("durable GitHub backup backfills, keeps every queued revision, retries conflicts and offline, and restores deleted ideas", async () => {
  const { db, adapter, store } = sqlite();
  // Expo SQLite is reused from the storage test mock when running the entire suite.
  const { SqliteJobRepository } =
    await import("../src/features/storage/stores/job-store");
  await migrateDatabase(adapter);
  const fixture = new GitHubFixture();
  const client = new GitHubClient(token, fixture.fetch);
  const backup = new BackupStore(store);
  const jobs = new SqliteJobRepository(store);
  const { SqliteValidationRepository } =
    await import("../src/features/storage/stores/validation-store");
  const validation = new SqliteValidationRepository(store);
  const foreignPath = "ideas/0000-foreign-capture-one.md";
  const files = new Map(fixture.files);
  files.set(foreignPath, fixture.blob(encodeText("Unrelated Markdown")));
  fixture.head = fixture.commit(fixture.tree(files), "Unrelated idea file", [
    fixture.head,
  ]);
  let audioReads = 0;
  const sync = new BackupSynchronizer(backup, {
    fingerprint: async () => "unchanged-audio",
    read: async () => {
      audioReads++;
      return "AQIDBA==";
    },
  });
  let activeRepo = repo;
  const handler = {
    kind: "sync-capture",
    run: (job) => sync.run(client, activeRepo, job),
  };
  let clock = new Date(Date.now() + 3000).toISOString();
  const run = () => drain(jobs, handler, backup, clock);
  try {
    seedCapture(db, "capture-one");
    seedCapture(db, "capture-two");
    await backup.setConnection(repo, true, 0);
    await backup.enqueueBatch();
    expect(
      (await backup.status(repo.credentialVersion)).jobs.map(
        (job) => job.captureId,
      ),
    ).toEqual([BACKUP_BATCH_ID]);
    fixture.conflictNextBatch = true;
    await run();
    expect(fixture.writes.map(({ method }) => method)).toEqual(["PATCH"]);
    expect(fixture.files.has("unrelated.txt")).toBe(true);
    const path = "ideas/2026-01-01-a-real-idea-capture-one.md";
    expect(fixture.snapshot(foreignPath)).toBe("Unrelated Markdown");
    expect(fixture.snapshot(path)).toContain("https://example.com/evidence");
    expect(fixture.snapshot(path)).not.toContain("file:///private");
    expect(fixture.snapshot(path)).toContain("Keep the original words 🙂");

    appendReport(db, "capture-one", 2, "Edited report");
    db.query(
      "UPDATE captures SET active_report_revision = 2 WHERE id = 'capture-one'",
    ).run();
    db.query(
      "UPDATE captures SET active_report_revision = 2 WHERE id = 'capture-one'",
    ).run();
    db.query(
      "UPDATE captures SET title = 'Renamed idea', starred = 1 WHERE id = 'capture-one'",
    ).run();
    db.query(
      `INSERT INTO messages (id, capture_id, role, content, status, client_request_id, report_revision, created_at, updated_at)
      VALUES ('message-1', 'capture-one', 'user', 'Keep this discussion', 'complete', 'request-1', 2, ?, ?)`,
    ).run(now, now);
    expect(
      (await backup.status(repo.credentialVersion)).jobs.map(
        (job) => job.payload.reason,
      ),
    ).toEqual(["report-updated", "star-toggle", "discussion-append"]);
    fixture.offline = true;
    const queued = await run();
    expect(queued.jobs[0].lastError.code).toBe("offline");
    expect(queued.jobs[0].attempts).toBe(0);
    expect(queued.jobs).toHaveLength(3);

    clock = new Date(Date.parse(queued.jobs[0].runAfter) + 1000).toISOString();
    fixture.offline = false;
    fixture.conflictNextPut = true;
    await run();
    const revisions = fixture.writes
      .filter((write) => write.file === path)
      .map(
        (write) =>
          readMetadata(decodeText(fixture.blobs.get(write.sha)), "idea")
            .capture,
      );
    expect(
      revisions.map((entry) => [entry.activeReportRevision, entry.starred]),
    ).toEqual([
      [2, false],
      [2, true],
    ]);
    expect(fixture.snapshot(path)).toContain('title: "Renamed idea"');
    expect(fixture.snapshot("threads/capture-one.md")).toContain(
      "Keep this discussion",
    );

    activeRepo = { ...repo, includeAudio: true };
    await backup.setConnection(activeRepo, false, 0);
    await run();
    expect(audioReads).toBe(1);
    const idea = { id: "capture-one", generation: 0 };
    await validation.start(idea, {
      assumption: "Nobody supports approvals.",
      check: "Check the product guide.",
      criteria: "A documented approval option challenges the claim.",
    });
    const validationJob = (
      await backup.status(repo.credentialVersion)
    ).jobs.find((job) => job.payload.reason === "validation-updated");
    await validation.finish(idea, 1, {
      observation: "The guide lists an approval option.",
      sourceUrl: "https://example.com/guide#approve",
      outcome: "challenges",
      decision: "revise",
      note: "Focus on switching cost.",
    });
    expect(
      (await backup.readJobSnapshot(validationJob.id)).validationRounds[0]
        .result,
    ).toBeNull();
    await validation.start(idea, {
      assumption: "The pilot has eligible participants.",
      check: "Ask the pilot coordinator.",
      criteria: "Two participants are available.",
    });
    await validation.finish(idea, 2, {
      observation: "",
      sourceUrl: null,
      outcome: "untested",
      decision: "park",
      note: "",
    });
    const rounds = await validation.list(idea.id);
    await run();
    expect(
      readMetadata(fixture.snapshot(path), "idea").validationRounds,
    ).toEqual(rounds);
    const historical = fixture.head;
    expect(fixture.files.get("audio/capture-one.wav")).toBe(
      fixture.files.get("audio/capture-two.wav"),
    );
    await backup.enqueueBatch();
    await run();
    expect(audioReads).toBe(1);
    expect(fixture.head).toBe(historical);

    db.query(
      `INSERT INTO deletion_tombstones (operation_id, target_kind, capture_id, secure_data, created_at)
      VALUES ('delete-one', 'capture', 'capture-one', 'not-applicable', ?)`,
    ).run(now);
    db.query("DELETE FROM captures WHERE id = 'capture-one'").run();
    await run();
    expect(fixture.files.has(path)).toBe(false);
    expect(fixture.files.has("audio/capture-one.wav")).toBe(false);
    expect(fixture.files.has("threads/capture-one.md")).toBe(false);
    expect(fixture.files.has("unrelated.txt")).toBe(true);

    const restore = new BackupRestore(store, async (id, metadata, content) => {
      expect(content).toBe("AQIDBA==");
      return {
        asset: { ...metadata, uri: `file:///local/${id}.wav` },
        discard() {},
      };
    });
    expect(
      await restore.restore(client, activeRepo, {
        commit: historical,
        ideaId: "capture-one",
      }),
    ).toEqual({ restored: 1, existing: 0, invalid: 0 });
    const restored = db
      .query("SELECT * FROM captures WHERE id = 'restored-capture-one'")
      .get();
    expect(restored.status).toBe("ready");
    expect(restored.active_report_revision).toBe(2);
    expect(restored.starred).toBe(1);
    expect(await validation.list("restored-capture-one")).toEqual(rounds);
    expect(JSON.parse(restored.audio_json).uri).toBe(
      "file:///local/restored-capture-one.wav",
    );
    expect(
      db
        .query(
          "SELECT content FROM messages WHERE capture_id = 'restored-capture-one'",
        )
        .get().content,
    ).toBe("Keep this discussion");
    expect(
      await restore.restore(client, activeRepo, {
        commit: historical,
        ideaId: "capture-one",
      }),
    ).toEqual({ restored: 0, existing: 1, invalid: 0 });
    expect(await restore.restore(client, activeRepo)).toEqual({
      restored: 0,
      existing: 1,
      invalid: 0,
    });
    db.query(
      `INSERT INTO deletion_tombstones (operation_id, target_kind, capture_id, secure_data, created_at)
      VALUES ('delete-recovered-copy', 'capture', 'restored-capture-one', 'not-applicable', ?)`,
    ).run(now);
    db.query("DELETE FROM captures WHERE id = 'restored-capture-one'").run();
    expect(
      await restore.restore(client, activeRepo, {
        commit: historical,
        ideaId: "one",
      }),
    ).toEqual({ restored: 0, existing: 0, invalid: 0 });
    const deletedIdea = { commit: historical, ideaId: "capture-one" };
    expect(await restore.restore(client, activeRepo, deletedIdea)).toEqual({
      restored: 1,
      existing: 0,
      invalid: 0,
    });
    expect(
      db
        .query("SELECT id FROM captures WHERE id = 'restored-2-capture-one'")
        .get(),
    ).toEqual({ id: "restored-2-capture-one" });
    expect(await restore.restore(client, activeRepo, deletedIdea)).toEqual({
      restored: 0,
      existing: 1,
      invalid: 0,
    });
    const fresh = sqlite();
    try {
      await migrateDatabase(fresh.adapter);
      const freshBackup = new BackupStore(fresh.store);
      await freshBackup.setConnection(repo, true, 0);
      const freshRestore = new BackupRestore(
        fresh.store,
        async (id, metadata) => ({
          asset: { ...metadata, uri: `file:///local/${id}.wav` },
          discard() {},
        }),
      );
      expect(await freshRestore.restore(client, repo)).toEqual({
        restored: 1,
        existing: 0,
        invalid: 0,
      });
      const headBefore = fixture.head;
      const freshSync = new BackupSynchronizer(freshBackup, {
        fingerprint: async () => {
          throw new Error("Unexpected audio fingerprint");
        },
        read: async () => {
          throw new Error("Unexpected audio upload");
        },
      });
      await drain(
        new SqliteJobRepository(fresh.store),
        {
          kind: "sync-capture",
          run: (job) => freshSync.run(client, repo, job),
        },
        freshBackup,
        clock,
      );
      expect(fixture.head).toBe(headBefore);
      expect(fixture.files.has("audio/capture-two.wav")).toBe(true);
    } finally {
      fresh.db.close();
    }
  } finally {
    db.close();
  }
});

test("retry scheduling honors the GitHub rate limit reset without exhausting attempts", async () => {
  const { db, adapter, store } = sqlite();
  const { SqliteJobRepository } =
    await import("../src/features/storage/stores/job-store");
  try {
    await migrateDatabase(adapter);
    const backup = new BackupStore(store);
    await backup.setConnection(repo, true, 0);
    const jobs = new SqliteJobRepository(store);
    const retryAt = new Date(Date.now() + 45 * 60 * 1000).toISOString();
    const handler = {
      kind: "sync-capture",
      async run() {
        const error = domainError(
          "rate-limited",
          "github-backup",
          "Rate limited",
          true,
        );
        error.detail.retryAt = retryAt;
        throw error;
      },
    };
    const status = await drain(
      jobs,
      handler,
      backup,
      new Date(Date.now() + 1000).toISOString(),
    );
    expect(status.jobs[0].status).toBe("retry-wait");
    expect(status.jobs[0].runAfter).toBe(retryAt);
    expect(status.jobs[0].attempts).toBe(0);
  } finally {
    db.close();
  }
});

test("schema migrations preserve an existing vault's processing jobs and constraints", async () => {
  const { db, adapter } = sqlite();
  const exec = adapter.execAsync;
  try {
    adapter.execAsync = async (sql) => {
      if (sql.includes("ALTER TABLE jobs RENAME TO jobs_v4"))
        throw new Error("Stop at v4");
      return exec(sql);
    };
    await expect(migrateDatabase(adapter)).rejects.toThrow("Stop at v4");
    expect(db.query("PRAGMA user_version").get().user_version).toBe(4);
    seedCapture(db, "capture-v4");
    db.query(
      `INSERT INTO jobs (id, capture_id, kind, revision, request_id, status, max_attempts, run_after,
      payload_json, input_revision, created_at, updated_at)
      VALUES ('old-job', 'capture-v4', 'generate-report', 1, 'old-request', 'queued', 3, ?, ?, 1, ?, ?)`,
    ).run(
      now,
      JSON.stringify({
        kind: "generate-report",
        transcriptRevision: 1,
        expectedActiveRevision: 1,
        researchEnabled: false,
        reason: "explicit-regenerate",
        explicitlyReplacedUserFields: [],
      }),
      now,
      now,
    );

    adapter.execAsync = exec;
    await migrateDatabase(adapter);
    expect(db.query("PRAGMA user_version").get().user_version).toBe(6);
    expect(
      db
        .query(
          "SELECT kind, revision, generation FROM jobs WHERE id = 'old-job'",
        )
        .get(),
    ).toEqual({ kind: "generate-report", revision: 1, generation: 0 });
    expect(
      db
        .query(
          "SELECT active_report_revision FROM captures WHERE id = 'capture-v4'",
        )
        .get().active_report_revision,
    ).toBe(1);
    expect(() =>
      db
        .query("UPDATE jobs SET request_id = 'edited' WHERE id = 'old-job'")
        .run(),
    ).toThrow("job identity is immutable");
    db.query("DELETE FROM captures WHERE id = 'capture-v4'").run();
    expect(db.query("SELECT * FROM jobs").all()).toEqual([]);
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  } finally {
    db.close();
  }
});

test("a vault wipe queues remote cleanup in the new generation and a full reset disconnects", async () => {
  const { db, adapter, store } = sqlite();
  const { SqliteDeletionRepository } =
    await import("../src/features/storage/stores/deletion-store");
  try {
    await migrateDatabase(adapter);
    const backup = new BackupStore(store);
    const deletions = new SqliteDeletionRepository(store);
    await backup.setConnection(repo, true, 0);
    seedCapture(db, "capture-wipe");
    await backup.reservePath(
      repo.id,
      "capture-wipe",
      "ideas/2026-01-01-a-real-idea-capture-wipe.md",
    );
    await deletions.stage({
      operationId: "wipe",
      target: { kind: "all-ideas" },
      requestedAt: now,
    });
    expect(await backup.generation()).toBe(1);
    expect((await backup.paths(repo.id)).get("capture-wipe").deleted).toBe(1);
    expect(
      (await backup.status(repo.credentialVersion)).jobs.map(
        ({ generation, captureId }) => [generation, captureId],
      ),
    ).toEqual([[1, BACKUP_BATCH_ID]]);
    await deletions.stage({
      operationId: "reset",
      target: { kind: "full-reset" },
      requestedAt: now,
    });
    expect(await backup.connection()).toBeNull();
    expect((await backup.paths(repo.id)).size).toBe(0);
    expect((await backup.status(repo.credentialVersion)).jobs).toEqual([]);
  } finally {
    db.close();
  }
});
