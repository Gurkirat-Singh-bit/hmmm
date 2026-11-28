/**
 * @file research.ts
 * @description Routes cited research through the configured native or external search provider.
 * @author Gurkirat Singh
 * @license MIT
 */

import type {
  AppPreferencesRecord,
  SecretStorePort,
} from "../domain/contracts";
import { domainError } from "../domain/errors";
import type {
  AiProviderPort,
  ProviderContext,
  ProviderRegistryPort,
  ResearchRequest,
} from "../domain/providers";

export async function runResearch(
  dependencies: { providers: ProviderRegistryPort; secrets: SecretStorePort },
  preferences: AppPreferencesRecord,
  context: ProviderContext,
  provider: AiProviderPort,
  request: ResearchRequest,
) {
  const source = preferences.researchSource;
  if (source.kind === "ai-native") {
    if (
      !provider.descriptor.capabilities["ai.research-with-citations"] ||
      !provider.research
    )
      throw domainError(
        "unsupported",
        "research",
        "This AI provider cannot perform native cited research. Choose SerpApi or a supported AI model.",
      );
    return provider.research(context, {
      ...request,
      requestId: `${request.requestId}:research`,
    });
  }

  const searchProvider = dependencies.providers.getSearch(source.providerId);
  if (!searchProvider)
    throw domainError(
      "unsupported",
      "research",
      "The selected external search provider is not supported.",
    );
  const searchCredential = await dependencies.secrets.readActive("search");
  if (!searchCredential?.secret.trim())
    throw domainError(
      "configuration-missing",
      "research",
      "Add a SerpApi key in Research settings first.",
    );
  const query = await provider.planResearchQuery(context, {
    ...request,
    requestId: `${request.requestId}:research:plan`,
  });
  return searchProvider.search(
    { apiKey: searchCredential.secret },
    {
      requestId: `${request.requestId}:research:search`,
      query,
      engine: source.engine,
    },
  );
}
