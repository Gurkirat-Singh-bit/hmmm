/**
 * @file config.ts
 * @description Defines GitHub endpoints, repository layout, and backup retry defaults.
 * @author Gurkirat Singh
 * @license MIT
 */

export const GITHUB_API = "https://api.github.com";
export const GITHUB_WEB = "https://github.com";
export const GITHUB_TOKEN_SETUP = `${GITHUB_WEB}/settings/personal-access-tokens/new`;
export const GITHUB_NEW_REPOSITORY = `${GITHUB_WEB}/new`;
export const BACKUP_README =
  "# Hmmmidea vault\n\nThis is my Hmmmidea vault. Ideas are backed up as Markdown.\n";
export const BACKUP_ATTEMPTS = 5;
export const BACKUP_BATCH_ID = ":github-backup:";
export const GITHUB_REQUEST_TIMEOUT = 60_000;
export const GITHUB_RETRY_FALLBACK = 60_000;
export const GITHUB_FILE_LIMIT = 100 * 1024 * 1024;
export const REPO_NAME = /^[a-z0-9_.-]{1,100}$/i;
export const OWNER_NAME = /^[a-z0-9](?:[a-z0-9-]{0,38})$/i;
export const CAPTURE_BACKUP_ID = /^[a-z0-9][a-z0-9_-]{0,127}$/i;
export const IDEA_PATH = /^ideas\/[a-z0-9][a-z0-9_-]{0,240}\.md$/i;
export const GIT_SHA = /^[a-f0-9]{40}$/i;

export const threadPath = (id: string) => `threads/${id}.md`;
export const audioPath = (id: string, extension: string) =>
  `audio/${id}.${extension}`;
