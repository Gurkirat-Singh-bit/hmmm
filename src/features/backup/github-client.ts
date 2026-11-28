/**
 * @file github-client.ts
 * @description Calls the GitHub REST API and reduces transport failures to safe backup errors.
 * @author Gurkirat Singh
 * @license MIT
 */

import { DomainError, domainError } from "../domain/errors";
import type { NormalizedErrorCode } from "../domain/contracts";
import {
  BACKUP_README,
  GITHUB_API,
  GITHUB_REQUEST_TIMEOUT,
  GITHUB_RETRY_FALLBACK,
  GIT_SHA,
  OWNER_NAME,
  REPO_NAME,
} from "./config";
import type {
  BackupClientPort,
  GitHubRepo,
  RemoteChange,
  RemoteTree,
  RepoTarget,
} from "./contracts";
import { encodeText } from "./encoding";

const sha = (value: unknown): string => {
  if (typeof value === "string" && GIT_SHA.test(value)) return value;
  throw domainError(
    "invalid-provider-output",
    "github-backup",
    "GitHub returned an invalid object ID.",
  );
};

const object = (value: unknown): Record<string, unknown> => {
  if (value && typeof value === "object" && !Array.isArray(value))
    return value as Record<string, unknown>;
  throw domainError(
    "invalid-provider-output",
    "github-backup",
    "GitHub returned an unexpected response.",
  );
};

function apiError(response: Response) {
  const status = response.status;
  const retryAfter = response.headers.get("retry-after");
  const limited =
    status === 429 ||
    (status === 403 &&
      (response.headers.get("x-ratelimit-remaining") === "0" ||
        retryAfter !== null));
  let code: NormalizedErrorCode = "provider-rejected";
  let message =
    "GitHub rejected this request. Check your repository and try again.";
  let retryable = false;
  let retryAt: string | undefined;
  if (limited) {
    code = "rate-limited";
    message =
      "GitHub rate limit reached. Backup will resume after the limit resets.";
    retryable = true;
    const now = Date.now();
    const reset = Number(response.headers.get("x-ratelimit-reset")) * 1000;
    const retry =
      retryAfter && /^\d+$/.test(retryAfter)
        ? now + Number(retryAfter) * 1000
        : Date.parse(retryAfter ?? "");
    retryAt = new Date(
      Math.max(now + GITHUB_RETRY_FALLBACK, reset || 0, retry || 0),
    ).toISOString();
  } else if (status === 401 || status === 403) {
    code = "authentication-failed";
    message =
      "GitHub denied access. Verify your token and its Contents read and write permission.";
  } else if (status === 404) {
    code = "not-found";
    message =
      "GitHub could not find this repository or file. Check your token’s repository access.";
  } else if (status === 409) {
    code = "conflict";
    message = "The GitHub repository changed during backup. Try again.";
    retryable = true;
  } else if (status === 422) {
    message =
      "GitHub rejected the change. Check the repository name, branch rules, or file size.";
  } else if (status >= 500) {
    code = "provider-unavailable";
    message = "GitHub is temporarily unavailable.";
    retryable = true;
  }
  return new DomainError({
    ...domainError(code, "github-backup", message, retryable).detail,
    providerId: "github",
    statusCode: status,
    ...(retryAt ? { retryAt } : {}),
  });
}

function isStatus(error: unknown, ...statuses: number[]) {
  return (
    error instanceof DomainError &&
    statuses.some((status) => error.detail.statusCode === status)
  );
}

export function parseRepoTarget(value: string): RepoTarget {
  const parts = value
    .trim()
    .replace(/^https:\/\/github\.com\//i, "")
    .replace(/\/$/, "")
    .split("/");
  if (
    parts.length !== 2 ||
    !OWNER_NAME.test(parts[0]) ||
    !REPO_NAME.test(parts[1]) ||
    parts[1] === "." ||
    parts[1] === ".."
  )
    throw domainError(
      "invalid-url",
      "github-backup",
      "Enter a GitHub repository as owner/name.",
    );
  return { owner: parts[0], name: parts[1] };
}

function parseRepo(value: unknown): GitHubRepo {
  const repo = object(value);
  const owner = object(repo.owner).login;
  if (repo.private !== true)
    throw domainError(
      "permission-denied",
      "github-backup",
      "Choose a private GitHub repository.",
    );
  if (
    typeof owner !== "string" ||
    !OWNER_NAME.test(owner) ||
    typeof repo.name !== "string" ||
    !REPO_NAME.test(repo.name) ||
    typeof repo.id !== "number" ||
    !Number.isSafeInteger(repo.id) ||
    typeof repo.default_branch !== "string" ||
    !repo.default_branch
  )
    throw domainError(
      "invalid-provider-output",
      "github-backup",
      "GitHub returned incomplete repository details.",
    );
  return {
    id: repo.id,
    owner,
    name: repo.name,
    defaultBranch: repo.default_branch,
  };
}

const repoPath = (repo: RepoTarget) =>
  `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`;
const pathSegments = (path: string) =>
  path.split("/").map(encodeURIComponent).join("/");
const contentPath = (repo: GitHubRepo, path: string) =>
  `${repoPath(repo)}/contents/${pathSegments(path)}`;
const gitPath = (repo: GitHubRepo) => `${repoPath(repo)}/git`;
const refPath = (repo: GitHubRepo) =>
  `heads/${pathSegments(repo.defaultBranch)}`;

export class GitHubClient implements BackupClientPort {
  constructor(
    private readonly token: string,
    private readonly transport: typeof fetch = fetch,
    private readonly beforeRequest?: () => Promise<void>,
  ) {}

  private async request(
    path: string,
    method = "GET",
    body?: object,
    accept = "application/vnd.github+json",
  ): Promise<unknown> {
    await this.beforeRequest?.();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GITHUB_REQUEST_TIMEOUT);
    try {
      const response = await this.transport(GITHUB_API + path, {
        method,
        redirect: "error",
        signal: controller.signal,
        headers: {
          Accept: accept,
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!response.ok) throw apiError(response);
      if (response.status === 204) return null;
      try {
        return await response.json();
      } catch {
        if (!controller.signal.aborted)
          throw domainError(
            "invalid-provider-output",
            "github-backup",
            "GitHub returned an unreadable response.",
            true,
          );
        throw domainError(
          "timeout",
          "github-backup",
          "GitHub did not respond in time.",
          true,
        );
      }
    } catch (error) {
      if (error instanceof DomainError) throw error;
      if (controller.signal.aborted)
        throw domainError(
          "timeout",
          "github-backup",
          "GitHub did not respond in time.",
          true,
        );
      throw domainError(
        "offline",
        "github-backup",
        "GitHub is unreachable. Your backup is queued.",
        true,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async verifyToken() {
    const login = object(await this.request("/user")).login;
    if (typeof login !== "string" || !OWNER_NAME.test(login))
      throw domainError(
        "invalid-provider-output",
        "github-backup",
        "GitHub did not return an account name.",
      );
    return login;
  }

  async listRepos() {
    const repos: GitHubRepo[] = [];
    for (let page = 1; ; page++) {
      const result = await this.request(
        `/user/repos?visibility=private&per_page=100&sort=full_name&page=${page}`,
      );
      if (!Array.isArray(result))
        throw domainError(
          "invalid-provider-output",
          "github-backup",
          "GitHub did not return a repository list.",
        );
      repos.push(
        ...result
          .filter((item) => object(item).private === true)
          .map(parseRepo),
      );
      if (result.length < 100) return repos;
    }
  }

  async createRepo(name: string) {
    if (!REPO_NAME.test(name) || name === "." || name === "..")
      throw domainError(
        "invalid-url",
        "github-backup",
        "Enter a valid GitHub repository name.",
      );
    const repo = parseRepo(
      await this.request("/user/repos", "POST", {
        name,
        private: true,
        auto_init: true,
        description: "This is my Hmmmidea vault",
      }),
    );
    await this.putContents(
      repo,
      "README.md",
      encodeText(BACKUP_README),
      "Document the Hmmmidea vault",
    );
    return repo;
  }

  async repository(target: RepoTarget) {
    return parseRepo(await this.request(repoPath(target)));
  }

  async verifyRepository(repo: GitHubRepo) {
    try {
      await this.head(repo);
    } catch (error) {
      if (
        !isStatus(error, 409, 404) ||
        (await this.contentSha(repo, "README.md"))
      )
        throw error;
      // GitHub's Git Data API needs an initial commit. Omit the branch only when initializing.
      await this.request(contentPath(repo, "README.md"), "PUT", {
        content: encodeText(BACKUP_README),
        message: "Initialize Hmmmidea vault",
      });
    }
    // Creating an unreferenced blob proves Contents write access without altering a branch.
    await this.createBlob(repo, encodeText(BACKUP_README));
  }

  private async contentSha(repo: GitHubRepo, path: string) {
    try {
      const data = object(
        await this.request(
          `${contentPath(repo, path)}?ref=${encodeURIComponent(repo.defaultBranch)}`,
          "GET",
          undefined,
          "application/vnd.github.object+json",
        ),
      );
      return sha(data.sha);
    } catch (error) {
      if (isStatus(error, 404, 409)) return null;
      throw error;
    }
  }

  async getContents(repo: GitHubRepo, path: string) {
    const current = await this.contentSha(repo, path);
    return current ? this.getBlob(repo, current) : null;
  }

  async putContents(
    repo: GitHubRepo,
    path: string,
    content: string,
    message: string,
  ) {
    for (let attempt = 0; ; attempt++) {
      const current = await this.contentSha(repo, path);
      if (current && (await this.getBlob(repo, current)) === content)
        return current;
      try {
        const result = object(
          await this.request(contentPath(repo, path), "PUT", {
            content,
            message,
            branch: repo.defaultBranch,
            ...(current ? { sha: current } : {}),
          }),
        );
        return sha(object(result.content).sha);
      } catch (error) {
        if (attempt || !isStatus(error, 409)) throw error;
      }
    }
  }

  async deleteContents(repo: GitHubRepo, path: string, message: string) {
    for (let attempt = 0; ; attempt++) {
      const current = await this.contentSha(repo, path);
      if (!current) return;
      try {
        await this.request(contentPath(repo, path), "DELETE", {
          sha: current,
          message,
          branch: repo.defaultBranch,
        });
        return;
      } catch (error) {
        if (isStatus(error, 404)) return;
        if (attempt || !isStatus(error, 409)) throw error;
      }
    }
  }

  private async head(repo: GitHubRepo) {
    const ref = object(
      await this.request(`${gitPath(repo)}/ref/${refPath(repo)}`),
    );
    return sha(object(ref.object).sha);
  }

  async getTree(repo: GitHubRepo, commit?: string): Promise<RemoteTree> {
    const head = commit ? sha(commit) : await this.head(repo);
    const data = object(await this.request(`${gitPath(repo)}/commits/${head}`));
    const tree = sha(object(data.tree).sha);
    const listing = object(
      await this.request(`${gitPath(repo)}/trees/${tree}?recursive=1`),
    );
    if (listing.truncated !== false || !Array.isArray(listing.tree))
      throw domainError(
        "unsupported",
        "github-backup",
        "GitHub could not return the complete repository tree.",
      );
    const files = new Map<string, string>();
    for (const value of listing.tree) {
      const entry = object(value);
      if (
        entry.type === "blob" &&
        entry.mode === "100644" &&
        typeof entry.path === "string"
      )
        files.set(entry.path, sha(entry.sha));
    }
    return { commit: head, tree, files };
  }

  async getBlob(repo: GitHubRepo, id: string) {
    const data = object(
      await this.request(`${gitPath(repo)}/blobs/${sha(id)}`),
    );
    if (data.encoding !== "base64" || typeof data.content !== "string")
      throw domainError(
        "invalid-provider-output",
        "github-backup",
        "GitHub returned an unreadable file.",
      );
    return data.content.replace(/\s/g, "");
  }

  async createBlob(repo: GitHubRepo, content: string) {
    const result = object(
      await this.request(`${gitPath(repo)}/blobs`, "POST", {
        encoding: "base64",
        content,
      }),
    );
    return sha(result.sha);
  }

  async batchCommit(
    repo: GitHubRepo,
    base: RemoteTree,
    changes: readonly RemoteChange[],
    message: string,
  ) {
    if (!changes.length) return;
    const carriedTree = object(
      await this.request(`${gitPath(repo)}/trees`, "POST", {
        base_tree: base.tree,
        tree: changes.map((change) => ({
          ...change,
          mode: "100644",
          type: "blob",
        })),
      }),
    );
    const commit = object(
      await this.request(`${gitPath(repo)}/commits`, "POST", {
        message,
        tree: sha(carriedTree.sha),
        parents: [base.commit],
      }),
    );
    try {
      await this.request(`${gitPath(repo)}/refs/${refPath(repo)}`, "PATCH", {
        sha: sha(commit.sha),
        force: false,
      });
    } catch (error) {
      if (isStatus(error, 422) && (await this.head(repo)) !== base.commit)
        throw domainError(
          "conflict",
          "github-backup",
          "The GitHub branch changed during backup. Try again.",
          true,
        );
      throw error;
    }
  }
}
