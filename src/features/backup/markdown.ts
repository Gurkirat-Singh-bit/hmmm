/**
 * @file markdown.ts
 * @description Renders readable Markdown and embeds versioned, portable restore metadata.
 * @author Gurkirat Singh
 * @license MIT
 */

import type {
  AudioAsset,
  CaptureRecord,
  MessageRecord,
  ReportRecord,
  SourceRecord,
} from "../domain/contracts";
import {
  evidenceOutcomes,
  validationDecisions,
  type ValidationRound,
} from "../validation/contracts";
import { CAPTURE_BACKUP_ID, IDEA_PATH } from "./config";
import { decodeText, encodeText } from "./encoding";

export type BackupSnapshot = Readonly<{
  capture: CaptureRecord;
  reports: readonly ReportRecord[];
  sources: readonly SourceRecord[];
  messages: readonly MessageRecord[];
  validationRounds?: readonly ValidationRound[];
}>;

export type PortableIdea = Readonly<{
  capture: Omit<CaptureRecord, "generation" | "audio" | "error" | "status">;
  reports: readonly Omit<ReportRecord, "generation">[];
  sources: readonly SourceRecord[];
  audio: Omit<AudioAsset, "uri"> | null;
  validationRounds?: readonly ValidationRound[];
}>;

export type PortableMessage = Omit<
  MessageRecord,
  "generation" | "error" | "reportUpdateProposal"
>;

const IDEA_MARKER = "hmmmidea:idea:v1";
const THREAD_MARKER = "hmmmidea:thread:v1";

export function ideaPath(
  capture: Pick<CaptureRecord, "id" | "createdAt" | "title">,
) {
  if (!CAPTURE_BACKUP_ID.test(capture.id))
    throw new Error("Invalid capture ID.");
  const slug =
    (capture.title ?? "")
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 55)
      .replace(/-$/, "") || "idea";
  return `ideas/${capture.createdAt.slice(0, 10)}-${slug}-${capture.id}.md`;
}

export function matchesIdeaPath(path: string, id: string) {
  return IDEA_PATH.test(path) && path.endsWith(`-${id}.md`);
}

function metadata(marker: string, value: unknown) {
  const canonical = JSON.stringify(value, (_key, entry: unknown) => {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry))
      return entry;
    return Object.fromEntries(
      Object.entries(entry).sort(([left], [right]) =>
        left < right ? -1 : left > right ? 1 : 0,
      ),
    );
  });
  return `<!-- ${marker} ${encodeText(canonical)} -->`;
}

export function readMetadata(
  markdown: string,
  kind: "idea" | "thread",
): unknown {
  const marker = kind === "idea" ? IDEA_MARKER : THREAD_MARKER;
  const line = markdown.trimEnd().split("\n").at(-1);
  const prefix = `<!-- ${marker} `;
  if (!line?.startsWith(prefix) || !line.endsWith(" -->")) return null;
  return JSON.parse(decodeText(line.slice(prefix.length, -4)));
}

function list(items: readonly string[]) {
  return items.length ? items.map((item) => `- ${item}`).join("\n") : "—";
}

export function renderIdea(snapshot: BackupSnapshot, includeAudio: boolean) {
  const { capture, reports, sources } = snapshot;
  const report = reports.find(
    ({ revision }) => revision === capture.activeReportRevision,
  );
  if (!report) throw new Error("Active report missing.");
  const title = capture.title ?? "Untitled idea";
  const {
    generation: _generation,
    audio,
    error: _error,
    status: _status,
    ...portableCapture
  } = capture;
  let portableAudio: PortableIdea["audio"] = null;
  if (includeAudio && audio) {
    const { uri: _uri, ...asset } = audio;
    portableAudio = asset;
  }
  const portable: PortableIdea = {
    capture: portableCapture,
    reports: reports.map(({ generation: _origin, ...entry }) => entry),
    sources,
    audio: portableAudio,
    ...(snapshot.validationRounds?.length
      ? { validationRounds: snapshot.validationRounds }
      : {}),
  };
  const fields = Object.entries(report.provenance)
    .filter(([, value]) => value.owner === "user")
    .map(([key]) => key);
  const sourceById = new Map(
    sources
      .filter((source) => source.reportRevision === report.revision)
      .map((source) => [source.id, source]),
  );
  const evidence = report.content.evidence.map((item) => {
    const links = item.sourceIds.flatMap((id) => {
      const source = sourceById.get(id);
      if (!source) return [];
      const label = source.title.replace(/[\[\]\\\r\n]/g, " ");
      const url = source.url.replace(/[<>\s]/g, encodeURIComponent);
      return [`[${label}](<${url}>)`];
    });
    return [item.text, ...links].join(" · ");
  });
  const frontmatter = Object.entries({
    id: capture.id,
    title,
    created: capture.createdAt,
    updated: capture.updatedAt,
    status: capture.status,
    starred: capture.starred,
    reportRevision: report.revision,
    userEditedFields: fields,
    generator: "hmmmidea",
  })
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
    .join("\n");
  return (
    [
      `---\n${frontmatter}\n---`,
      `# ${title.replace(/[\r\n]/g, " ")}`,
      `## The gist\n\n${report.content.gist}`,
      `## Evidence\n\n${list(evidence)}`,
      `## Risk check\n\n${list(report.content.risks)}`,
      `## Next move\n\n${report.content.nextMove}`,
      ...(snapshot.validationRounds?.length
        ? [
            "## Validation history",
            ...snapshot.validationRounds.map(({ round, plan, result }) =>
              [
                `### Test ${round}`,
                `Assumption: ${plan.assumption}`,
                `Check: ${plan.check}`,
                `Decision criteria: ${plan.criteria}`,
                result?.observation && `Observation: ${result.observation}`,
                result?.sourceUrl &&
                  `[Source](<${result.sourceUrl.replace(/[<>\s]/g, encodeURIComponent)}>)`,
                result &&
                  `${evidenceOutcomes[result.outcome]} · ${validationDecisions[result.decision]}`,
                result?.note,
              ]
                .filter(Boolean)
                .join("\n\n"),
            ),
          ]
        : []),
      ...(report.content.verdict
        ? [`## Verdict\n\n${report.content.verdict}`]
        : []),
      `## Original words\n\n${capture.transcript?.text ?? ""}`,
      metadata(IDEA_MARKER, portable),
    ].join("\n\n") + "\n"
  );
}

export function renderThread(id: string, messages: readonly MessageRecord[]) {
  const portable: PortableMessage[] = messages.map(
    ({
      generation: _generation,
      error: _error,
      reportUpdateProposal: _proposal,
      ...message
    }) => message,
  );
  return (
    [
      "# Discussion",
      ...portable.map(
        (message) =>
          `**${message.role === "user" ? "You" : "Assistant"}** · ${message.createdAt}\n\n${message.content}`,
      ),
      metadata(THREAD_MARKER, { id, messages: portable }),
    ].join("\n\n") + "\n"
  );
}
