/**
 * @file contracts.ts
 * @description Defines non-secret backup settings, durable job inputs, and the GitHub client boundary.
 * @author Gurkirat Singh
 * @license MIT
 */

export type RepoTarget = Readonly<{ owner: string; name: string }>;

export type GitHubRepo = RepoTarget &
  Readonly<{
    id: number;
    defaultBranch: string;
  }>;

export type BackupConnection = GitHubRepo &
  Readonly<{
    username: string;
    credentialVersion: string;
    enabled: true;
    includeDiscussion: boolean;
    includeAudio: boolean;
  }>;

export type SyncJobPayload = Readonly<{
  kind: "sync-capture";
  credentialVersion: string;
  expectedReportRevision: number;
  reason:
    | "capture-ready"
    | "report-updated"
    | "validation-updated"
    | "star-toggle"
    | "discussion-append"
    | "audio-retained"
    | "delete"
    | "manual-sync"
    | "backfill";
}>;

export type RemoteTree = Readonly<{
  commit: string;
  tree: string;
  files: ReadonlyMap<string, string>;
}>;

export type RemoteChange = Readonly<{ path: string; sha: string | null }>;

export type CaptureSyncState = Readonly<{
  capture_id: string;
  remote_path: string;
  blob_sha: string | null;
  thread_sha: string | null;
  audio_path: string | null;
  audio_sha: string | null;
  audio_fingerprint: string | null;
  synced_report_revision: number;
  synced_job_revision: number;
  synced_at: string | null;
  deleted: number;
}>;

export interface BackupClientPort {
  verifyToken(): Promise<string>;
  listRepos(): Promise<GitHubRepo[]>;
  createRepo(name: string): Promise<GitHubRepo>;
  repository(target: RepoTarget): Promise<GitHubRepo>;
  verifyRepository(repo: GitHubRepo): Promise<void>;
  getContents(repo: GitHubRepo, path: string): Promise<string | null>;
  putContents(
    repo: GitHubRepo,
    path: string,
    content: string,
    message: string,
  ): Promise<string>;
  deleteContents(
    repo: GitHubRepo,
    path: string,
    message: string,
  ): Promise<void>;
  getTree(repo: GitHubRepo, commit?: string): Promise<RemoteTree>;
  getBlob(repo: GitHubRepo, sha: string): Promise<string>;
  createBlob(repo: GitHubRepo, content: string): Promise<string>;
  batchCommit(
    repo: GitHubRepo,
    base: RemoteTree,
    changes: readonly RemoteChange[],
    message: string,
  ): Promise<void>;
}
