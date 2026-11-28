/**
 * @file IdeaValidation.tsx
 * @description Renders a saved idea’s evidence checks, results, and test history.
 * @author Gurkirat Singh
 * @license MIT
 */

import { CheckIcon } from "phosphor-react-native";
import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { colors, onboardingFonts, radii } from "@/constants/theme";
import type { CaptureRecord } from "@/features/domain/contracts";
import { normalizeError } from "@/features/domain/errors";
import {
  VALIDATION_TEXT_LIMIT,
  VALIDATION_URL_LIMIT,
  evidenceOutcomes,
  validationDecisions,
  type ValidationPlan,
  type ValidationResult,
  type ValidationRound,
} from "@/features/validation/contracts";
import { findValidationSources } from "@/features/validation/research";
import { getVaultDatabase } from "@/features/vault/vault-runtime";

type Candidate = Awaited<ReturnType<typeof findValidationSources>>[number];

export function IdeaValidation({
  capture,
  rounds,
  suggestedAssumption,
  suggestedCheck,
  onChange,
  onOpenSource,
  onResearchSettings,
}: {
  capture: CaptureRecord;
  rounds: readonly ValidationRound[];
  suggestedAssumption?: string;
  suggestedCheck?: string;
  onChange(): void;
  onOpenSource(url: string, domain: string): Promise<void>;
  onResearchSettings(): void;
}) {
  const latest = rounds.at(-1);
  const active = latest && !latest.result ? latest : null;
  const [planning, setPlanning] = useState(false);
  const [recordingResult, setRecordingResult] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [plan, setPlan] = useState<ValidationPlan>({
    assumption: "",
    check: "",
    criteria: "",
  });
  const [observation, setObservation] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [outcome, setOutcome] = useState<ValidationResult["outcome"] | null>(
    null,
  );
  const [decision, setDecision] = useState<ValidationResult["decision"] | null>(
    null,
  );
  const [note, setNote] = useState("");
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [searching, setSearching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const savingRef = useRef(false);
  const searchingRef = useRef(false);

  function openPlan() {
    setNotice(null);
    setPlan({
      assumption: latest
        ? ""
        : (suggestedAssumption?.slice(0, VALIDATION_TEXT_LIMIT) ?? ""),
      check: latest
        ? ""
        : (suggestedCheck?.slice(0, VALIDATION_TEXT_LIMIT) ?? ""),
      criteria: "",
    });
    setPlanning(true);
  }

  async function save(operation: () => Promise<void>) {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setNotice(null);
    try {
      await operation();
      onChange();
    } catch (error) {
      setNotice(normalizeError(error, "database").message);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function start() {
    await save(async () => {
      const database = await getVaultDatabase();
      await database.repositories.validation.start(capture, plan);
      setPlanning(false);
    });
  }

  async function finish() {
    if (!active || !outcome || !decision) {
      setNotice("Choose what the evidence showed and what you’ll do next.");
      return;
    }
    await save(async () => {
      const database = await getVaultDatabase();
      await database.repositories.validation.finish(capture, active.round, {
        observation,
        sourceUrl,
        outcome,
        decision,
        note,
      });
      setCandidates(null);
      setRecordingResult(false);
      setShowSettings(false);
      setObservation("");
      setSourceUrl("");
      setOutcome(null);
      setDecision(null);
      setNote("");
    });
  }

  async function search() {
    if (!active || searchingRef.current) return;
    searchingRef.current = true;
    setSearching(true);
    setNotice(null);
    setShowSettings(false);
    try {
      setCandidates(await findValidationSources(capture, active.round));
    } catch (error) {
      const failure = normalizeError(error, "research");
      setNotice(failure.message);
      setShowSettings(
        failure.code === "configuration-missing" ||
          failure.code === "unsupported",
      );
    } finally {
      searchingRef.current = false;
      setSearching(false);
    }
  }

  async function openSource(url: string) {
    try {
      await onOpenSource(url, new URL(url).hostname);
    } catch {
      setNotice("That source link could not be opened safely.");
    }
  }

  const completed = rounds.filter((round) => round.result);
  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.title}>
        Validate this idea
      </Text>
      {active ? (
        <>
          <Text style={styles.label}>Still untested</Text>
          <RoundPlan plan={active.plan} />
          <Text style={styles.body}>
            Searching shares this assumption with your configured AI provider.
          </Text>
          <Action
            label={searching ? "Finding sources…" : "Find sources to check"}
            disabled={searching || saving}
            onPress={() => void search()}
          />
          {showSettings ? (
            <Action label="Research settings" onPress={onResearchSettings} />
          ) : null}
          {candidates ? (
            candidates.length ? (
              <View style={styles.stack}>
                <Text style={styles.body}>
                  Open a source to check what it says about your assumption.
                </Text>
                {candidates.map((source) => (
                  <View key={source.id} style={styles.source}>
                    <Pressable
                      accessibilityRole="link"
                      onPress={() => void openSource(source.url)}
                      style={styles.link}
                    >
                      <Text style={styles.linkText}>{source.title}</Text>
                      <Text style={styles.body}>{source.domain}</Text>
                    </Pressable>
                    {source.preview ? (
                      <Text numberOfLines={3} style={styles.body}>
                        {source.preview.origin === "source-excerpt"
                          ? "Source excerpt"
                          : "Search preview"}{" "}
                        · {source.preview.text}
                      </Text>
                    ) : null}
                    <Action
                      label={
                        sourceUrl === source.url
                          ? "Source selected"
                          : "Use this source link"
                      }
                      onPress={() => {
                        setSourceUrl(source.url);
                        setRecordingResult(true);
                      }}
                    />
                  </View>
                ))}
              </View>
            ) : (
              <Text style={styles.body}>
                No sources were returned. You can add one yourself or record
                what you observed.
              </Text>
            )
          ) : null}
          {recordingResult ? (
            <>
              <Choices<ValidationResult["outcome"]>
                label="What does the evidence show?"
                options={evidenceOutcomes}
                value={outcome}
                onChange={setOutcome}
              />
              <Field
                label={
                  outcome === "untested"
                    ? "Why wasn’t it tested? (optional)"
                    : "What happened or what did the source say?"
                }
                value={observation}
                onChange={setObservation}
              />
              <Field
                label="Source link (optional)"
                value={sourceUrl}
                onChange={setSourceUrl}
                url
              />
              <Choices<ValidationResult["decision"]>
                label="What will you do next?"
                options={validationDecisions}
                value={decision}
                onChange={setDecision}
              />
              <Field
                label={
                  decision === "revise"
                    ? "What will you change?"
                    : "Decision note (optional)"
                }
                value={note}
                onChange={setNote}
              />
              <Action
                label={
                  saving
                    ? "Saving…"
                    : outcome === "untested"
                      ? "Close test"
                      : "Save result"
                }
                primary
                disabled={saving || searching}
                onPress={() => void finish()}
              />
            </>
          ) : (
            <Action
              label="Record a result"
              primary
              onPress={() => setRecordingResult(true)}
            />
          )}
        </>
      ) : planning ? (
        <>
          {latest?.result?.decision === "revise" ? (
            <View style={styles.stack}>
              <Text style={styles.label}>Revised direction</Text>
              <Text style={styles.body}>{latest.result.note}</Text>
            </View>
          ) : null}
          <Field
            label="Assumption to check"
            value={plan.assumption}
            onChange={(assumption) => setPlan({ ...plan, assumption })}
          />
          <Field
            label="How will you check it?"
            value={plan.check}
            onChange={(check) => setPlan({ ...plan, check })}
          />
          <Field
            label="What result would change your mind?"
            value={plan.criteria}
            onChange={(criteria) => setPlan({ ...plan, criteria })}
          />
          <Action
            label={saving ? "Saving…" : "Start test"}
            primary
            disabled={saving}
            onPress={() => void start()}
          />
          <Action
            label="Cancel"
            disabled={saving}
            onPress={() => {
              setPlanning(false);
              setNotice(null);
            }}
          />
        </>
      ) : (
        <>
          {latest?.result ? (
            <ResultSummary entry={latest} onOpenSource={openSource} />
          ) : suggestedAssumption ? (
            <View style={styles.stack}>
              <Text style={styles.label}>Suggested starting point</Text>
              <Text numberOfLines={3} style={styles.body}>
                {suggestedAssumption}
              </Text>
            </View>
          ) : (
            <Text style={styles.body}>
              Pick one assumption and check it against a source or a real
              observation.
            </Text>
          )}
          <Action
            label={latest ? "Start another test" : "Plan a test"}
            primary
            onPress={openPlan}
          />
        </>
      )}
      {notice ? (
        <Text accessibilityLiveRegion="polite" style={styles.notice}>
          {notice}
        </Text>
      ) : null}
      {completed.length > (active || planning ? 0 : 1) ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: historyOpen }}
            onPress={() => setHistoryOpen(!historyOpen)}
            style={styles.link}
          >
            <Text style={styles.linkText}>
              {historyOpen ? "Hide previous tests" : "Show previous tests"}
            </Text>
          </Pressable>
          {historyOpen
            ? completed
                .filter((entry) => active || planning || entry !== latest)
                .reverse()
                .map((entry) => (
                  <View key={entry.round} style={styles.source}>
                    <Text accessibilityRole="header" style={styles.label}>
                      Test {entry.round}
                    </Text>
                    <ResultSummary entry={entry} onOpenSource={openSource} />
                  </View>
                ))
            : null}
        </>
      ) : null}
    </View>
  );
}

function RoundPlan({ plan }: { plan: ValidationPlan }) {
  return (
    <View style={styles.stack}>
      <Text style={styles.label}>Assumption</Text>
      <Text style={styles.body}>{plan.assumption}</Text>
      <Text style={styles.label}>How to check</Text>
      <Text style={styles.body}>{plan.check}</Text>
      <Text style={styles.label}>What would change your mind</Text>
      <Text style={styles.body}>{plan.criteria}</Text>
    </View>
  );
}

function ResultSummary({
  entry,
  onOpenSource,
}: {
  entry: ValidationRound;
  onOpenSource(url: string): Promise<void>;
}) {
  const result = entry.result;
  if (!result) return null;
  const { sourceUrl } = result;
  return (
    <View style={styles.stack}>
      <RoundPlan plan={entry.plan} />
      <Text style={styles.label}>
        {evidenceOutcomes[result.outcome]} ·{" "}
        {validationDecisions[result.decision]}
      </Text>
      {result.observation ? (
        <Text style={styles.body}>{result.observation}</Text>
      ) : null}
      {sourceUrl ? (
        <Pressable
          accessibilityRole="link"
          onPress={() => void onOpenSource(sourceUrl)}
          style={styles.link}
        >
          <Text style={styles.linkText}>Open saved source</Text>
        </Pressable>
      ) : null}
      {result.note ? (
        <>
          <Text style={styles.label}>
            {result.decision === "revise"
              ? "Revised direction"
              : "Decision note"}
          </Text>
          <Text style={styles.body}>{result.note}</Text>
        </>
      ) : null}
    </View>
  );
}

function Field({
  label,
  value,
  onChange,
  url = false,
}: {
  label: string;
  value: string;
  onChange(text: string): void;
  url?: boolean;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize={url ? "none" : "sentences"}
        autoCorrect={!url}
        keyboardType={url ? "url" : "default"}
        maxLength={url ? VALIDATION_URL_LIMIT : VALIDATION_TEXT_LIMIT}
        multiline={!url}
        onChangeText={onChange}
        style={[styles.input, !url && styles.multiline]}
        value={value}
      />
    </View>
  );
}

function Choices<Key extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Record<Key, string>;
  value: Key | null;
  onChange(value: Key): void;
}) {
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={styles.stack}
    >
      <Text style={styles.label}>{label}</Text>
      <View style={styles.choices}>
        {(Object.keys(options) as Key[]).map((key) => (
          <Action
            key={key}
            selection={value === key}
            label={options[key]}
            onPress={() => onChange(key)}
          />
        ))}
      </View>
    </View>
  );
}

function Action({
  label,
  onPress,
  primary = false,
  disabled = false,
  selection,
}: {
  label: string;
  onPress(): void;
  primary?: boolean;
  disabled?: boolean;
  selection?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole={selection === undefined ? "button" : "radio"}
      accessibilityState={{
        disabled,
        ...(selection === undefined ? {} : { checked: selection }),
      }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        primary && styles.primary,
        selection === true && styles.selected,
        (pressed || disabled) && styles.dimmed,
      ]}
    >
      {selection ? (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <CheckIcon color={colors.ink} size={16} weight="bold" />
        </View>
      ) : null}
      <Text style={[styles.label, primary && styles.inverse]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.primarySoft,
    borderRadius: radii.large,
    padding: 16,
    gap: 12,
  },
  title: {
    color: colors.ink,
    fontFamily: onboardingFonts.displayBold,
    fontSize: 20,
  },
  label: {
    color: colors.ink,
    fontFamily: onboardingFonts.bodyBold,
    fontSize: 14,
    lineHeight: 20,
  },
  body: {
    color: colors.inkSecondary,
    fontFamily: onboardingFonts.bodyRegular,
    fontSize: 14,
    lineHeight: 21,
  },
  stack: { gap: 8 },
  field: { gap: 6 },
  input: {
    minHeight: 48,
    padding: 12,
    backgroundColor: colors.canvas,
    borderRadius: radii.medium,
    color: colors.ink,
    fontFamily: onboardingFonts.bodyRegular,
    fontSize: 15,
    borderWidth: 1,
    borderColor: colors.lineStrong,
  },
  multiline: { minHeight: 78, textAlignVertical: "top" },
  choices: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  button: {
    minHeight: 48,
    flexDirection: "row",
    gap: 6,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radii.medium,
    backgroundColor: colors.canvas,
  },
  primary: { backgroundColor: colors.ink },
  inverse: { color: colors.inkInverse },
  selected: {
    backgroundColor: colors.primary,
    borderWidth: 1,
    borderColor: colors.ink,
  },
  dimmed: { opacity: 0.65 },
  link: { minHeight: 48, justifyContent: "center" },
  linkText: {
    color: colors.ink,
    fontFamily: onboardingFonts.bodyBold,
    textDecorationLine: "underline",
    fontSize: 14,
    lineHeight: 20,
  },
  source: {
    gap: 8,
    padding: 12,
    borderRadius: radii.medium,
    backgroundColor: colors.canvasSoft,
  },
  notice: {
    color: colors.ink,
    fontFamily: onboardingFonts.bodyBold,
    backgroundColor: colors.dangerSoft,
    borderRadius: radii.small,
    padding: 10,
    fontSize: 13,
  },
});
