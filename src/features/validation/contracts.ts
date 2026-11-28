/**
 * @file contracts.ts
 * @description Defines validation plans, observed results, decisions, and input limits.
 * @author Gurkirat Singh
 * @license MIT
 */

export const VALIDATION_TEXT_LIMIT = 4_000;
export const VALIDATION_URL_LIMIT = 2_048;

export const evidenceOutcomes = {
  supports: "Supports it",
  challenges: "Challenges it",
  inconclusive: "Inconclusive",
  untested: "Not tested",
} as const;

export const validationDecisions = {
  continue: "Continue",
  revise: "Revise idea",
  retest: "Test again",
  park: "Park idea",
} as const;

export type ValidationPlan = Readonly<{
  assumption: string;
  check: string;
  criteria: string;
}>;

export type ValidationResult = Readonly<{
  observation: string;
  sourceUrl: string | null;
  outcome: keyof typeof evidenceOutcomes;
  decision: keyof typeof validationDecisions;
  note: string;
}>;

export type ValidationRound = Readonly<{
  round: number;
  plan: ValidationPlan;
  result: ValidationResult | null;
  startedAt: string;
  completedAt: string | null;
}>;
