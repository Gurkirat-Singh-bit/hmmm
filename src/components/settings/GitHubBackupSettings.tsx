/**
 * @file GitHubBackupSettings.tsx
 * @description Presents private GitHub setup, backup health, content controls, and vault restore.
 * @author Gurkirat Singh
 * @license MIT
 */

import * as Clipboard from "expo-clipboard";
import { ArrowSquareOutIcon } from "phosphor-react-native";
import { useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { SettingsSubpage } from "./SettingsSubpage";
import { colors, onboardingFonts, radii, spacing } from "@/constants/theme";
import {
  BACKUP_BATCH_ID,
  GITHUB_NEW_REPOSITORY,
  GITHUB_TOKEN_SETUP,
  GITHUB_WEB,
} from "@/features/backup/config";
import type { GitHubRepo } from "@/features/backup/contracts";
import { parseRepoTarget } from "@/features/backup/github-client";
import { useBackup } from "@/features/backup/use-backup";

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.panel}>
      <Text accessibilityRole="header" style={styles.heading}>
        {title}
      </Text>
      {children}
    </View>
  );
}

function Caption({ children }: { children: ReactNode }) {
  return <Text style={styles.caption}>{children}</Text>;
}

function Action({
  label,
  onPress,
  disabled,
  tone = "secondary",
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: "primary" | "secondary" | "danger" | "link";
}) {
  return (
    <Pressable
      accessibilityRole={tone === "link" ? "link" : "button"}
      disabled={disabled}
      accessibilityState={{ disabled }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        styles[tone],
        (pressed || disabled) && styles.dim,
      ]}
    >
      <Text
        style={[styles.actionText, tone === "primary" && styles.primaryText]}
      >
        {label}
      </Text>
      {tone === "link" && (
        <ArrowSquareOutIcon aria-hidden size={17} color={colors.ink} />
      )}
    </Pressable>
  );
}

function Field({ label, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        placeholderTextColor={colors.inkMuted}
        style={styles.input}
        {...props}
      />
    </View>
  );
}

function Toggle({
  label,
  detail,
  value,
  onChange,
  disabled,
}: {
  label: string;
  detail: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled: boolean;
}) {
  return (
    <View style={styles.toggle}>
      <View style={styles.toggleCopy}>
        <Text style={styles.label}>{label}</Text>
        <Caption>{detail}</Caption>
      </View>
      <Switch
        accessibilityLabel={label}
        accessibilityHint={detail}
        disabled={disabled}
        onValueChange={onChange}
        value={value}
        trackColor={{ true: colors.primary, false: colors.lineStrong }}
      />
    </View>
  );
}

export function GitHubBackupSettings() {
  const { data, busy, error, notice, run, reload } = useBackup();
  const connection = data?.connection;
  const status = data?.status;
  const [target, setTarget] = useState("");
  const [token, setToken] = useState("");
  const [setup, setSetup] = useState(false);
  const [setupToken, setSetupToken] = useState("");
  const [createName, setCreateName] = useState("");
  const [repos, setRepos] = useState<GitHubRepo[] | null>(null);
  const [filter, setFilter] = useState("");
  const [replaceToken, setReplaceToken] = useState(false);
  const [commit, setCommit] = useState("");
  const [id, setId] = useState("");
  const [historical, setHistorical] = useState(false);
  const disabled = Boolean(busy);
  const failed = status?.jobs.filter((job) => job.status === "failed") ?? [];
  const pending = status?.jobs.filter((job) => job.status !== "failed") ?? [];
  const rateLimit = pending.find(
    (job) => job.lastError?.code === "rate-limited",
  );
  const offline = pending.some((job) => job.lastError?.code === "offline");
  const tokenInvalid = failed.some(
    (job) => job.lastError?.code === "authentication-failed",
  );
  const connectionsUrl = connection
    ? `${GITHUB_WEB}/${connection.owner}/${connection.name}`
    : "";

  const open = (url: string) => {
    void Linking.openURL(url).catch(() =>
      Alert.alert("Couldn’t open GitHub", "Open GitHub in your browser."),
    );
  };
  const paste = (set: (value: string) => void) => {
    void Clipboard.getStringAsync()
      .then((value) => set(value.trim()))
      .catch(() =>
        Alert.alert(
          "Couldn’t read the clipboard",
          "Paste into the token field instead.",
        ),
      );
  };
  const select = (repo: GitHubRepo) => {
    setTarget(`${repo.owner}/${repo.name}`);
    setSetup(false);
    setSetupToken("");
    setRepos(null);
  };
  const restore = () => {
    Alert.alert(
      "Restore ideas from GitHub?",
      "Missing ideas will be added to this device. Existing ideas will be kept.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Restore",
          onPress: () =>
            void run("Restoring ideas", async (backup) => {
              const result = await backup.restore(
                historical ? { commit: commit.trim(), ideaId: id.trim() } : {},
              );
              if (!result.restored && !result.existing && !result.invalid)
                return "No Hmmmidea backups were found.";
              return `Restored ${result.restored}. Already on this device ${result.existing}. Unreadable ${result.invalid}.`;
            }),
        },
      ],
    );
  };

  return (
    <SettingsSubpage
      title="GitHub Backup"
      supporting="Keep a private, recoverable copy of your ideas."
    >
      <View style={styles.body}>
        {!connection ? (
          <>
            <Panel title="What is backed up">
              <Caption>
                Hmmmidea sends reports, transcripts, and included discussions or
                recordings directly to your private GitHub repository over
                HTTPS. GitHub can read those files. Your token stays in Android
                protected storage.
              </Caption>
            </Panel>
            {data && (
              <Panel title="Choose a private repository">
                <Field
                  label="Repository"
                  placeholder="owner/repository"
                  value={target}
                  onChangeText={setTarget}
                  editable={!disabled}
                />
                <Action
                  label="Create a private repository on GitHub"
                  tone="link"
                  onPress={() => open(GITHUB_NEW_REPOSITORY)}
                />
                <Action
                  label={
                    setup
                      ? "Hide repository tools"
                      : "Browse or create in the app"
                  }
                  disabled={disabled}
                  onPress={() => {
                    setSetup(!setup);
                    setSetupToken("");
                    setRepos(null);
                  }}
                />
                {setup && (
                  <>
                    <Caption>
                      Use an existing token to browse its private repositories.
                      Creating one here requires a classic token with repo scope
                      or a token with GitHub repository creation permission.
                    </Caption>
                    <Field
                      label="Temporary setup token"
                      placeholder="Paste your token"
                      value={setupToken}
                      onChangeText={setSetupToken}
                      secureTextEntry
                      editable={!disabled}
                    />
                    <Action
                      label="Paste setup token"
                      disabled={disabled}
                      onPress={() => paste(setSetupToken)}
                    />
                    <Action
                      label="List private repositories"
                      disabled={disabled || !setupToken.trim()}
                      onPress={() =>
                        void run(
                          "Loading private repositories",
                          async (backup) =>
                            setRepos(await backup.listRepos(setupToken)),
                        )
                      }
                    />
                    {repos &&
                      (repos.length ? (
                        <>
                          <Field
                            label="Search repositories"
                            value={filter}
                            onChangeText={setFilter}
                            placeholder="Filter by owner or name"
                            editable={!disabled}
                          />
                          {repos
                            .filter((repo) =>
                              `${repo.owner}/${repo.name}`
                                .toLowerCase()
                                .includes(filter.trim().toLowerCase()),
                            )
                            .map((repo) => (
                              <Action
                                key={repo.id}
                                label={`${repo.owner}/${repo.name}`}
                                disabled={disabled}
                                onPress={() => select(repo)}
                              />
                            ))}
                          {!repos.some((repo) =>
                            `${repo.owner}/${repo.name}`
                              .toLowerCase()
                              .includes(filter.trim().toLowerCase()),
                          ) && (
                            <Caption>
                              No repositories match your search.
                            </Caption>
                          )}
                        </>
                      ) : (
                        <Caption>
                          No private repositories are visible to this token.
                        </Caption>
                      ))}
                    <Field
                      label="New repository name"
                      placeholder="hmmmidea-vault"
                      value={createName}
                      onChangeText={setCreateName}
                      editable={!disabled}
                    />
                    <Action
                      label="Create private repository"
                      disabled={
                        disabled || !setupToken.trim() || !createName.trim()
                      }
                      onPress={() =>
                        void run(
                          "Creating private repository",
                          async (backup) => {
                            select(
                              await backup.createRepo(setupToken, createName),
                            );
                            setCreateName("");
                            return "Repository created. Generate a token scoped to it below.";
                          },
                        )
                      }
                    />
                  </>
                )}
              </Panel>
            )}
          </>
        ) : (
          <>
            <Panel title="Backup status">
              <Caption>Connected as {connection.username}</Caption>
              <Action
                label={`${connection.owner}/${connection.name}`}
                tone="link"
                onPress={() => open(connectionsUrl)}
              />
              <Caption>
                {status?.lastSync
                  ? `Last synced ${new Date(status.lastSync).toLocaleString()}`
                  : "Waiting for the first sync."}
              </Caption>
              <Text accessibilityLiveRegion="polite" style={styles.label}>
                {rateLimit
                  ? "Rate limited · backup will resume automatically"
                  : offline
                    ? "Offline · backup is queued"
                    : pending.length
                      ? `${pending.length} pending ${pending.length === 1 ? "job" : "jobs"}`
                      : "No pending jobs"}
              </Text>
              {rateLimit && (
                <Caption>
                  Next attempt after{" "}
                  {new Date(rateLimit.runAfter).toLocaleString()}.
                </Caption>
              )}
              {status?.localIdeas === 0 && (
                <Caption>
                  No report-ready ideas on this device. You can restore ideas
                  from GitHub below.
                </Caption>
              )}
              {tokenInvalid && (
                <Caption>
                  GitHub rejected the saved token. Replace it to resume backup.
                </Caption>
              )}
              {failed.map((job) => {
                const title =
                  job.captureId === BACKUP_BATCH_ID
                    ? "Vault sync"
                    : (status?.titles.get(job.captureId) ??
                      (job.payload.reason === "delete"
                        ? "Deleted idea"
                        : "Untitled idea"));
                return (
                  <View key={job.id} style={styles.failure}>
                    <Text style={styles.label}>{title}</Text>
                    <Caption>
                      {job.lastError?.message ?? "Backup failed. Try again."}
                    </Caption>
                    <Action
                      label={`Retry ${title}`}
                      disabled={disabled || tokenInvalid}
                      onPress={() =>
                        void run("Queuing retry", (backup) =>
                          backup.store.retry(
                            job.id,
                            connection.credentialVersion,
                          ),
                        )
                      }
                    />
                  </View>
                );
              })}
              <Action
                label="Sync all now"
                tone="primary"
                disabled={disabled || tokenInvalid}
                onPress={() =>
                  void run("Queuing vault sync", async (backup) => {
                    await backup.store.enqueueBatch();
                    return "Vault sync queued.";
                  })
                }
              />
            </Panel>
            <Panel title="Include in backup">
              <Toggle
                label="Discussion threads"
                detail="Save discussion messages alongside each report. Turning this off removes the current thread files."
                value={connection.includeDiscussion}
                disabled={disabled}
                onChange={(includeDiscussion) =>
                  void run("Updating backup", (backup) =>
                    backup.updateOptions({
                      includeDiscussion,
                      includeAudio: connection.includeAudio,
                    }),
                  )
                }
              />
              <Toggle
                label="Source audio"
                detail="Upload retained recordings. Turning this off keeps recordings already backed up."
                value={connection.includeAudio}
                disabled={disabled}
                onChange={(includeAudio) =>
                  void run("Updating backup", (backup) =>
                    backup.updateOptions({
                      includeDiscussion: connection.includeDiscussion,
                      includeAudio,
                    }),
                  )
                }
              />
            </Panel>
            <Panel title="Restore to this device">
              <Caption>
                Add ideas missing from this device, including backed-up
                discussion and audio when available.
              </Caption>
              <Toggle
                label="Restore from Git history"
                detail="Use an earlier commit to recover deleted ideas."
                value={historical}
                disabled={disabled}
                onChange={setHistorical}
              />
              {historical && (
                <>
                  <Field
                    label="Full commit SHA"
                    placeholder="40-character commit SHA"
                    value={commit}
                    onChangeText={setCommit}
                    editable={!disabled}
                  />
                  <Field
                    label="Idea ID (optional)"
                    placeholder="ID from the Markdown frontmatter"
                    value={id}
                    onChangeText={setId}
                    editable={!disabled}
                  />
                </>
              )}
              <Action
                label="Restore ideas"
                disabled={
                  disabled || tokenInvalid || (historical && !commit.trim())
                }
                onPress={restore}
              />
            </Panel>
            <Panel title="Connection">
              <Action
                label={
                  replaceToken
                    ? "Cancel token replacement"
                    : "Replace GitHub token"
                }
                disabled={disabled}
                onPress={() => {
                  setTarget(`${connection.owner}/${connection.name}`);
                  setToken("");
                  setReplaceToken(!replaceToken);
                }}
              />
              <Action
                label="Disconnect"
                tone="danger"
                disabled={disabled}
                onPress={() =>
                  Alert.alert(
                    "Disconnect GitHub Backup?",
                    "Backup stops and the saved token is removed. Local ideas and files already on GitHub are kept.",
                    [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Disconnect",
                        style: "destructive",
                        onPress: () =>
                          void run("Disconnecting", async (backup) => {
                            await backup.disconnect();
                            setReplaceToken(false);
                            setToken("");
                            setTarget("");
                            return "GitHub Backup disconnected.";
                          }),
                      },
                    ],
                  )
                }
              />
            </Panel>
          </>
        )}
        {((!connection && target.trim()) || replaceToken) && (
          <Panel title="Verify GitHub token">
            <Caption>
              Select only the chosen repository. Set Contents to Read and write.
              GitHub adds Metadata read access automatically.
            </Caption>
            <Action
              label="Create a fine-grained token"
              tone="link"
              onPress={() => open(GITHUB_TOKEN_SETUP)}
            />
            <Field
              label="GitHub personal access token"
              placeholder="Paste your token"
              value={token}
              onChangeText={setToken}
              secureTextEntry
              editable={!disabled}
            />
            <Action
              label="Paste token"
              disabled={disabled}
              onPress={() => paste(setToken)}
            />
            <Action
              label={
                connection ? "Verify and replace token" : "Verify and connect"
              }
              tone="primary"
              disabled={disabled || !token.trim()}
              onPress={() =>
                void run("Verifying token and repository", async (backup) => {
                  await backup.connect(parseRepoTarget(target), token);
                  setToken("");
                  setReplaceToken(false);
                  return "GitHub Backup connected.";
                })
              }
            />
          </Panel>
        )}
        {((!data && !error) || busy) && (
          <View style={styles.toggle} accessibilityLiveRegion="polite">
            <ActivityIndicator color={colors.ink} />
            <Caption>{busy ?? "Loading backup settings"}</Caption>
          </View>
        )}
        {(error || notice) && (
          <Text
            accessibilityRole={error ? "alert" : undefined}
            accessibilityLiveRegion="polite"
            style={[styles.notice, error && styles.danger]}
          >
            {error ?? notice}
          </Text>
        )}
        {!data && error && (
          <Action
            label="Retry loading backup settings"
            disabled={disabled}
            onPress={reload}
          />
        )}
      </View>
    </SettingsSubpage>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.item },
  panel: {
    backgroundColor: colors.canvas,
    borderRadius: radii.large,
    padding: spacing.item,
    gap: spacing.compact,
  },
  heading: {
    color: colors.ink,
    fontFamily: onboardingFonts.displayBold,
    fontSize: 18,
  },
  caption: {
    color: colors.inkMuted,
    fontFamily: onboardingFonts.bodyRegular,
    fontSize: 14,
    lineHeight: 21,
  },
  label: {
    color: colors.ink,
    fontFamily: onboardingFonts.bodyBold,
    fontSize: 15,
  },
  field: { gap: 6, marginVertical: 3 },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.medium,
    color: colors.ink,
    backgroundColor: colors.canvasSoft,
    fontFamily: onboardingFonts.bodyRegular,
    fontSize: 15,
    paddingHorizontal: spacing.item,
  },
  action: {
    minHeight: 48,
    borderRadius: radii.pill,
    justifyContent: "center",
    alignItems: "center",
    flexDirection: "row",
    gap: spacing.compact,
    paddingHorizontal: spacing.item,
    paddingVertical: spacing.compact,
  },
  actionText: {
    flexShrink: 1,
    textAlign: "center",
    color: colors.ink,
    fontFamily: onboardingFonts.bodyBold,
    fontSize: 14,
  },
  primary: { backgroundColor: colors.ink },
  primaryText: { color: colors.inkInverse },
  secondary: { backgroundColor: colors.surfaceMuted },
  link: { backgroundColor: colors.primarySoft },
  danger: { backgroundColor: colors.dangerSoft },
  dim: { opacity: 0.58 },
  toggle: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.item,
  },
  toggleCopy: { flex: 1, gap: 3 },
  failure: {
    gap: spacing.compact,
    borderTopWidth: 1,
    borderColor: colors.line,
    paddingTop: spacing.compact,
  },
  notice: {
    borderRadius: radii.medium,
    backgroundColor: colors.calmSoft,
    padding: spacing.item,
    color: colors.ink,
    fontFamily: onboardingFonts.bodyRegular,
    fontSize: 14,
  },
});
