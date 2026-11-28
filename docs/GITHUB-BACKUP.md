# GitHub Backup

Hmmmidea can mirror report-ready ideas to a private GitHub repository. SQLite stays the source of truth, and the app keeps working offline. The backup includes reports and original words. Discussion is on by default. Source audio is off by default.

## Connect

1. Open **Settings → GitHub Backup** and select a private repository. Enter `owner/repository`, open GitHub to create a repository, or use the in-app repository tools with a temporary setup token.
2. Create a fine-grained personal access token for only that repository. Grant **Contents: Read and write**. GitHub adds **Metadata: Read** automatically. A classic token with `repo` scope also works.
3. Paste the token and select **Verify and connect**. Hmmmidea checks the authenticated account, repository privacy, and Contents write access. It initializes a blank repository with a vault README if needed.
4. The first sync backfills the existing vault. **Sync all now** queues another reconciliation.

The temporary setup token is used only for listing or creating repositories. In-app creation needs a classic token with `repo` scope or a token with repository creation permission and sufficient Contents access to write the README. Creating the repository first makes it selectable when configuring a repository-scoped token. [GitHub repository API](https://docs.github.com/en/rest/repos/repos?apiVersion=2022-11-28)

## What syncs

- Each finalized report, later report revision, title or star change, and persisted discussion message queues backup work in the same SQLite transaction as the change. Interim assistant streaming chunks stay local. Audio changes are included when source-audio upload is enabled.
- One durable batch creates a commit for changed files when you connect, change content options, or select **Sync all now**. Unchanged files produce no commit. The batch leaves unrelated repository files in place.
- The backup runs alongside transcription and reporting. A device that closes the app or loses connectivity can continue from SQLite on a later run. Settings shows the pending count, last successful sync, offline waits, GitHub rate-limit waits, and failed jobs. Retry individual failures or replace an expired token.
- Discussion opt-out removes current mirrored thread files during reconciliation. Audio opt-out stops uploads and keeps prior recordings. Deleting an idea removes its known files from the current branch while Git history preserves old commits. A full app reset disconnects backup and keeps remote files.
- Disconnect removes the stored token and cancels backup jobs. It keeps local ideas and remote files. File mappings survive disconnect so reconnecting to the same repository can reuse paths and reconcile deletions. GitHub stores readable files, and GitHub access and retention settings apply. Revoke a token from your GitHub account if you want to invalidate it there too.

## Restore an idea

Connect the repository, then select **Restore ideas** under **Restore to this device**. Restore adds missing ideas and keeps existing local records. Reports, their sources and edit provenance, transcripts, saved discussions, and available backed-up audio are restored into the Vault.

To recover deleted ideas, turn on **Restore from Git history** and paste a full commit SHA from before the deletion. You can also paste an idea ID from its Markdown frontmatter to restore just that idea. An idea with a local deletion tombstone is restored as a new local copy. Repeating the restore skips records already present. Restore uses the versioned data written by Hmmmidea. A manually authored Markdown document needs to be captured separately.

## Repository format

| Path | Content |
| --- | --- |
| `README.md` | Vault description when Hmmmidea creates or initializes the repository |
| `ideas/YYYY-MM-DD-title-capture-id.md` | Stable path, frontmatter, report, original words, and versioned restore metadata |
| `threads/capture-id.md` | Saved discussion messages, author names, and timestamps |
| `audio/capture-id.ext` | Original recording in its retained container, such as WAV |

The idea frontmatter includes ID, title, creation and update timestamps, status, star state, report revision, user-edited fields, and the Hmmmidea generator marker. Evidence includes credential-free HTTPS links. The restore metadata excludes local audio paths, provider and GitHub credentials, drafts, and transient errors. Each Git revision contains both readable Markdown and the restore metadata for that snapshot.

## Implementation

- SQLite schema version 5 adds typed backup preferences, repository-scoped `capture_sync` mappings, and an event snapshot outbox. It extends the existing durable jobs table with `sync-capture` while retaining the original processing-job constraints. Sync revisions uniquely identify queued mutations for each capture. A deletion mapping survives local deletion until remote cleanup succeeds.
- The PAT uses Android SecureStore under `github-pat`. SQLite stores only repository identity, options, and an opaque credential version. Repository visibility is checked before each sync. GitHub errors are reduced to safe messages before persistence.
- Per-file Contents writes compare current content and retry a 409 once with the latest SHA. Vault reconciliation uses Git blobs, a tree based on the current tree, one commit, and a non-forced ref update. If the ref moves, a single rebuild uses the latest tree. An audio fingerprint and the remote blob SHA let unchanged files skip re-upload. GitHub's 100 MiB file limit applies. [GitHub Git trees API](https://docs.github.com/en/rest/git/trees?apiVersion=2022-11-28)
- The runner preserves offline and rate-limited jobs without spending their retry budget. Rate-limit waits honor the response headers. A dedicated lane in the existing foreground runner keeps backup requests from delaying transcription and reporting. The app does not schedule backup after Android suspends its JavaScript runtime.
- The Bun tests cover response parsing, secret redaction, v4 migration, durable retries, report and discussion snapshots, path stability, single-commit reconciliation, audio deduplication, deletion, and restore against a simulated GitHub REST API.
