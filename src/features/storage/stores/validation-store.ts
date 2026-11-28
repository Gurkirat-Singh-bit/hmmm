/**
 * @file validation-store.ts
 * @description Persists one open validation test and its completed result per idea.
 * @author Gurkirat Singh
 * @license MIT
 */

import type { SQLiteDatabase } from "expo-sqlite";
import type { CaptureRecord } from "../../domain/contracts";
import { domainError } from "../../domain/errors";
import {
  VALIDATION_TEXT_LIMIT,
  VALIDATION_URL_LIMIT,
  evidenceOutcomes,
  validationDecisions,
  type ValidationPlan,
  type ValidationResult,
  type ValidationRound,
} from "../../validation/contracts";
import type { SqliteStore } from "../connection";
import {
  getCapture,
  hasCredentialParameters,
  json,
  requireCurrentGeneration,
  requireHttps,
} from "./store-shared";

type ValidationRow = {
  round: number;
  plan_json: string;
  result_json: string | null;
  started_at: string;
  completed_at: string | null;
};

export function mapValidationRound(row: ValidationRow): ValidationRound {
  const result = row.result_json
    ? (JSON.parse(row.result_json) as ValidationResult)
    : null;
  return {
    round: row.round,
    plan: JSON.parse(row.plan_json) as ValidationPlan,
    result: result
      ? { ...result, sourceUrl: safeValidationSourceUrl(result.sourceUrl) }
      : null,
    startedAt: row.started_at,
    completedAt: row.completed_at,
  };
}

export async function listValidationRounds(
  database: SQLiteDatabase,
  captureId: string,
) {
  return (
    await database.getAllAsync<ValidationRow>(
      "SELECT * FROM validation_rounds WHERE capture_id = ? ORDER BY round",
      [captureId],
    )
  ).map(mapValidationRound);
}

function field(value: string, label: string, required = true) {
  const cleaned = value.trim();
  if ((required && !cleaned) || cleaned.length > VALIDATION_TEXT_LIMIT)
    throw domainError(
      "conflict",
      "database",
      `Enter ${label} within ${VALIDATION_TEXT_LIMIT} characters.`,
    );
  return cleaned;
}

async function requireIdea(
  database: SQLiteDatabase,
  idea: Pick<CaptureRecord, "id" | "generation">,
) {
  await requireCurrentGeneration(database, idea.generation);
  if ((await getCapture(database, idea.id))?.generation !== idea.generation)
    throw domainError(
      "not-found",
      "database",
      "This idea is no longer available.",
    );
}

export async function insertValidationRound(
  database: SQLiteDatabase,
  captureId: string,
  entry: ValidationRound,
) {
  await database.runAsync(
    `INSERT INTO validation_rounds (capture_id, round, plan_json, result_json, started_at, completed_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      captureId,
      entry.round,
      json(entry.plan),
      entry.result ? json(entry.result) : null,
      entry.startedAt,
      entry.completedAt,
    ],
  );
}

export class SqliteValidationRepository {
  constructor(private readonly store: SqliteStore) {}

  list(captureId: string) {
    return this.store.read((database) =>
      listValidationRounds(database, captureId),
    );
  }

  start(idea: Pick<CaptureRecord, "id" | "generation">, plan: ValidationPlan) {
    return this.store.write(async (database) => {
      await requireIdea(database, idea);
      const latest = await database.getFirstAsync<ValidationRow>(
        "SELECT * FROM validation_rounds WHERE capture_id = ? ORDER BY round DESC LIMIT 1",
        [idea.id],
      );
      if (latest && !latest.completed_at)
        throw domainError(
          "conflict",
          "database",
          "Finish the current test before starting another.",
        );
      const entry = {
        round: (latest?.round ?? 0) + 1,
        plan: {
          assumption: field(plan.assumption, "an assumption"),
          check: field(plan.check, "a way to check the assumption"),
          criteria: field(plan.criteria, "what would change your mind"),
        },
        result: null,
        startedAt: new Date().toISOString(),
        completedAt: null,
      } satisfies ValidationRound;
      await insertValidationRound(database, idea.id, entry);
      return entry;
    });
  }

  finish(
    idea: Pick<CaptureRecord, "id" | "generation">,
    round: number,
    result: ValidationResult,
  ) {
    return this.store.write(async (database) => {
      await requireIdea(database, idea);
      const url = result.sourceUrl?.trim();
      const sourceUrl = url ? validationSourceUrl(url) : null;
      if (
        !Object.hasOwn(evidenceOutcomes, result.outcome) ||
        !Object.hasOwn(validationDecisions, result.decision)
      )
        throw domainError(
          "conflict",
          "database",
          "Choose an evidence outcome and a decision.",
        );
      const saved = {
        observation: field(
          result.observation,
          "an observation or checked source passage",
          result.outcome !== "untested",
        ),
        sourceUrl,
        outcome: result.outcome,
        decision: result.decision,
        note: field(
          result.note,
          "what you would change",
          result.decision === "revise",
        ),
      } satisfies ValidationResult;
      const updated = await database.runAsync(
        `UPDATE validation_rounds SET result_json = ?, completed_at = ?
         WHERE capture_id = ? AND round = ? AND completed_at IS NULL`,
        [json(saved), new Date().toISOString(), idea.id, round],
      );
      if (!updated.changes)
        throw domainError(
          "conflict",
          "database",
          "This test has already been closed or was removed.",
        );
    });
  }
}

export function validationSourceUrl(url: string) {
  const normalized = safeValidationSourceUrl(url);
  if (normalized) return normalized;
  throw domainError(
    "invalid-url",
    "database",
    "Enter an HTTPS source link without credentials.",
  );
}

export function safeValidationSourceUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const normalized = parsed.toString();
    if (normalized.length > VALIDATION_URL_LIMIT) return null;
    const fragment = parsed.hash.slice(1);
    const queryOffset = fragment.indexOf("?");
    const fragmentParameters =
      queryOffset === -1
        ? [fragment]
        : [fragment, fragment.slice(queryOffset + 1)];
    if (
      fragmentParameters.some(
        (parameters) =>
          parameters.includes("=") &&
          hasCredentialParameters(new URLSearchParams(parameters)),
      )
    )
      return null;
    requireHttps({ url: normalized, domain: parsed.hostname });
    return normalized;
  } catch {
    return null;
  }
}
