/**
 * @file research.ts
 * @description Finds source leads for an open validation test under the existing research consent.
 * @author Gurkirat Singh
 * @license MIT
 */

import type { CaptureRecord } from "../domain/contracts";
import { domainError } from "../domain/errors";
import { readPreferences, providerCredentials } from "../onboarding/storage";
import { supportsProviderResearch } from "../provider/config";
import { providerRegistry } from "../provider/registry";
import { runResearch } from "../provider/research";
import { safeValidationSourceUrl } from "../storage/stores/validation-store";
import { getVaultDatabase } from "../vault/vault-runtime";

export async function findValidationSources(
  capture: Pick<CaptureRecord, "id" | "generation">,
  round: number,
) {
  const database = await getVaultDatabase();
  const [current, rounds, preferences] = await Promise.all([
    database.repositories.captures.get(capture.id),
    database.repositories.validation.list(capture.id),
    readPreferences(),
  ]);
  const active = rounds.at(-1);
  if (
    current?.generation !== capture.generation ||
    active?.round !== round ||
    active.result
  )
    throw domainError("conflict", "research", "This test is no longer open.");

  if (
    !preferences.researchEnabled ||
    preferences.researchConsent.status !== "granted"
  )
    throw domainError(
      "configuration-missing",
      "research",
      "Enable web research in Research settings to find sources.",
    );

  const selection = preferences.aiProvider;
  const provider =
    selection.providerId && providerRegistry.getAi(selection.providerId);
  if (!provider || !selection.model)
    throw domainError(
      "configuration-missing",
      "research",
      "Choose an AI provider and model in Settings first.",
    );
  if (
    preferences.researchSource.kind === "ai-native" &&
    !supportsProviderResearch(provider.descriptor.id, selection.model)
  )
    throw domainError(
      "unsupported",
      "research",
      "This model cannot search the web in Hmmmidea. Choose a supported model or SerpApi.",
    );

  const credential = await providerCredentials.readActive("ai");
  const result = await runResearch(
    { providers: providerRegistry, secrets: providerCredentials },
    preferences,
    { selection, apiKey: credential?.secret ?? null },
    provider,
    {
      requestId: `validation:${capture.id}:${round}:${Date.now()}`,
      captureId: capture.id,
      transcript: "",
      targetClaim: active.plan.assumption,
      languageTag: preferences.languageTag,
    },
  );
  return result.sources.flatMap((source) => {
    const url = safeValidationSourceUrl(source.url);
    if (!url) return [];
    return [
      {
        ...source,
        url,
        // Model-written summaries remain source leads. Only show text from the search or citation adapter.
        preview: result.findings.find(
          (finding) => finding.origin && finding.sourceIds.includes(source.id),
        ),
      },
    ];
  });
}
