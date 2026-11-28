/**
 * @file use-model-catalog.ts
 * @description React hook for loading and refreshing provider model catalogs.
 * @author Gurkirat Singh
 * @license MIT
 */

import { useCallback, useEffect, useRef, useState } from "react";

import {
  cachedModels,
  CatalogKind,
  loadModelCatalog,
} from "@/features/provider/model-discovery";
import { ProviderDefinition } from "@/features/onboarding/provider-config";
export function useModelCatalog(
  kind: CatalogKind,
  provider: ProviderDefinition,
  apiKey: string,
  endpoint: string,
) {
  const [models, setModels] = useState(() => cachedModels(kind, provider));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);
  const needsKey = provider.authentication !== "optional-bearer";
  const canRefresh = Boolean(
    provider.modelsUrl && (!needsKey || apiKey.trim()),
  );

  const load = useCallback(
    async (refresh = false) => {
      const currentRequest = ++requestId.current;
      if (provider.id === "custom") {
        setModels([]);
        setError(null);
        setLoading(false);
        return;
      }
      if (needsKey && !apiKey.trim()) {
        setModels(cachedModels(kind, provider));
        setError(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const discoveredModels = await loadModelCatalog(
          kind,
          provider,
          apiKey,
          endpoint,
          refresh,
        );
        if (currentRequest === requestId.current) {
          setModels([
            ...new Set([...provider.starterModels, ...discoveredModels]),
          ]);
        }
      } catch (reason) {
        if (currentRequest === requestId.current) {
          setModels(cachedModels(kind, provider));
          setError(
            reason instanceof Error ? reason.message : "Could not load models.",
          );
        }
      } finally {
        if (currentRequest === requestId.current) setLoading(false);
      }
    },
    [apiKey, endpoint, kind, needsKey, provider],
  );

  const [catalogAnchor, setCatalogAnchor] = useState({
    apiKey,
    endpoint,
    kind,
    provider,
  });
  // Reset the catalog while rendering whenever the provider inputs change, so
  // stale models never linger while a new catalog is being fetched.
  if (
    catalogAnchor.apiKey !== apiKey ||
    catalogAnchor.endpoint !== endpoint ||
    catalogAnchor.kind !== kind ||
    catalogAnchor.provider !== provider
  ) {
    setCatalogAnchor({ apiKey, endpoint, kind, provider });
    setModels(cachedModels(kind, provider));
    setLoading(false);
    setError(null);
  }

  useEffect(() => {
    requestId.current += 1;
    if (!canRefresh) return;
    const timer = setTimeout(() => void load(), 450);
    return () => {
      clearTimeout(timer);
      requestId.current += 1;
    };
  }, [apiKey, canRefresh, kind, load, provider]);

  return { canRefresh, models, loading, error, refresh: () => void load(true) };
}
