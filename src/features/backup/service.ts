/**
 * @file service.ts
 * @description Coordinates backup connection consent, protected credentials, and serialized GitHub activity.
 * @author Gurkirat Singh
 * @license MIT
 */

import { domainError } from "../domain/errors";
import { commitCredentialChange } from "../onboarding/credential-transaction";
import {
  clearGitHubCredential,
  createCredentialVersion,
  providerCredentials,
} from "../storage/secure-storage";
import type { JobHandler, JobRecord } from "../jobs/contracts";
import type { BackupConnection, RepoTarget } from "./contracts";
import { GitHubClient, parseRepoTarget } from "./github-client";
import { nativeBackupAudio, writeBackupAudio } from "./native-audio";
import { BackupRestore, type RestoreSelection } from "./restore";
import type { BackupStore } from "./store";
import { BackupSynchronizer } from "./sync";

export class BackupService {
  private readonly sync: BackupSynchronizer;
  private readonly importer: BackupRestore;
  private tail: Promise<unknown> = Promise.resolve();
  private disconnectPending = false;

  constructor(readonly store: BackupStore) {
    this.sync = new BackupSynchronizer(store, nativeBackupAudio);
    this.importer = new BackupRestore(store.store, writeBackupAudio);
  }

  private serialize<T>(work: () => Promise<T>) {
    const next = this.tail.then(work);
    this.tail = next.catch(() => undefined);
    return next;
  }

  private trimmedToken(token: string) {
    const value = token.trim();
    if (!value || /\s/.test(value))
      throw domainError(
        "authentication-failed",
        "github-backup",
        "Paste a valid GitHub personal access token.",
      );
    return value;
  }

  listRepos(token: string) {
    return new GitHubClient(this.trimmedToken(token)).listRepos();
  }

  createRepo(token: string, name: string) {
    return new GitHubClient(this.trimmedToken(token)).createRepo(name.trim());
  }

  connect(target: RepoTarget, token: string) {
    return this.serialize(async () => {
      const generation = await this.store.generation();
      const secret = this.trimmedToken(token);
      const client = new GitHubClient(secret);
      const username = await client.verifyToken();
      const repo = await client.repository(
        parseRepoTarget(`${target.owner}/${target.name}`),
      );
      await client.verifyRepository(repo);
      const previous = await this.store.connection();
      const sameTarget =
        previous?.id === repo.id &&
        previous.defaultBranch === repo.defaultBranch;
      const credentialVersion = sameTarget
        ? previous.credentialVersion
        : createCredentialVersion();
      const connection: BackupConnection = {
        ...repo,
        username,
        credentialVersion,
        enabled: true,
        includeDiscussion: previous?.includeDiscussion ?? true,
        includeAudio: previous?.includeAudio ?? false,
      };
      try {
        await commitCredentialChange(
          providerCredentials,
          { github: { kind: "github", version: credentialVersion, secret } },
          () =>
            this.store.setConnection(connection, true, generation, sameTarget),
        );
      } catch (error) {
        if (
          (await this.store.generation()) !== generation &&
          !(await this.store.connection())
        )
          await clearGitHubCredential();
        throw error;
      }
    });
  }

  updateOptions(
    options: Pick<BackupConnection, "includeDiscussion" | "includeAudio">,
  ) {
    return this.serialize(async () => {
      const generation = await this.store.generation();
      const connection = await this.store.connection();
      if (connection)
        await this.store.setConnection(
          { ...connection, ...options },
          false,
          generation,
        );
    });
  }

  disconnect() {
    this.disconnectPending = true;
    return this.serialize(async () => {
      await clearGitHubCredential();
      await this.store.disconnect();
    }).finally(() => {
      this.disconnectPending = false;
    });
  }

  private async client(connection: BackupConnection, generation: number) {
    const credential = await providerCredentials.readActive("github");
    if (!credential || credential.version !== connection.credentialVersion)
      throw domainError(
        "authentication-failed",
        "github-backup",
        "The GitHub token is unavailable. Reconnect backup.",
      );
    return new GitHubClient(credential.secret, fetch, async () => {
      const active = await this.store.connection();
      if (
        this.disconnectPending ||
        active?.credentialVersion !== connection.credentialVersion ||
        (await this.store.generation()) !== generation
      )
        throw domainError(
          "cancelled",
          "github-backup",
          "The GitHub backup connection changed.",
        );
    });
  }

  restore(selection: RestoreSelection) {
    return this.serialize(async () => {
      const generation = await this.store.generation();
      const connection = await this.store.connection();
      if (!connection)
        throw domainError(
          "configuration-missing",
          "github-backup",
          "Connect a private GitHub repository first.",
        );
      const client = await this.client(connection, generation);
      const repo = await client.repository(connection);
      if (repo.id !== connection.id)
        throw domainError(
          "conflict",
          "github-backup",
          "The repository changed. Reconnect your backup.",
        );
      return this.importer.restore(client, connection, selection);
    });
  }

  handler(): JobHandler {
    return {
      kind: "sync-capture",
      run: (job: JobRecord) =>
        this.serialize(async () => {
          if (job.kind !== "sync-capture") return;
          const connection = await this.store.connection();
          if (
            connection?.credentialVersion !== job.payload.credentialVersion ||
            (await this.store.generation()) !== job.generation
          )
            return;
          await this.sync.run(
            await this.client(connection, job.generation),
            connection,
            job,
          );
        }),
    };
  }
}
