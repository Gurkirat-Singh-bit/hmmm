/**
 * @file use-idea-detail.ts
 * @description React state and actions for loading, editing, retrying, and deleting one idea.
 * @author Gurkirat Singh
 * @license MIT
 */

import { useCallback, useEffect, useState } from "react";

import type {
  CaptureRecord,
  NormalizedError,
  ReportRecord,
  ReportRevision,
  SourceRecord,
} from "@/features/domain/contracts";
import { normalizeError } from "@/features/domain/errors";
import type { JobRecord } from "@/features/jobs/contracts";
import type { ValidationRound } from "@/features/validation/contracts";

import { getVaultDatabase } from "./vault-runtime";

export type IdeaDetailState = Readonly<{
  loading: boolean;
  data: Readonly<{
    capture: CaptureRecord;
    report: ReportRecord | null;
    revisions: readonly ReportRecord[];
    sources: readonly SourceRecord[];
    jobs: readonly JobRecord[];
    validationRounds: readonly ValidationRound[];
    isProvisional: boolean;
  }> | null;
  error: NormalizedError | null;
}>;
export function useIdeaDetail(
  captureId: string | undefined,
  selectedRevision: ReportRevision | null,
) {
  const [state, setState] = useState<IdeaDetailState>(() => ({
    loading: Boolean(captureId),
    data: null,
    error: null,
  }));
  const [refreshToken, setRefreshToken] = useState(0);
  const [previousCaptureId, setPreviousCaptureId] = useState(captureId);
  const refresh = useCallback(() => setRefreshToken((token) => token + 1), []);

  // Reset the detail while rendering whenever the requested capture changes.
  if (previousCaptureId !== captureId) {
    setPreviousCaptureId(captureId);
    setState({ loading: Boolean(captureId), data: null, error: null });
  }

  useEffect(() => {
    if (!captureId) return;
    let active = true;
    let unsubscribe: (() => void) | null = null;
    const load = async () => {
      try {
        const database = await getVaultDatabase();
        const capture = await database.repositories.captures.get(captureId);
        if (!capture) {
          if (active) setState({ loading: false, data: null, error: null });
          return;
        }
        const [activeReport, provisional, revisions, jobs, validationRounds] =
          await Promise.all([
            database.repositories.reports.getActive(captureId),
            database.repositories.reports.getLatestProvisional(captureId),
            database.repositories.reports.listRevisions(captureId),
            database.repositories.jobs.listForCapture(captureId),
            database.repositories.validation.list(captureId),
          ]);
        const report =
          selectedRevision === null
            ? (activeReport ?? provisional)
            : await database.repositories.reports.get(
                captureId,
                selectedRevision,
              );
        const sources = report
          ? await database.repositories.reports.listSources(
              captureId,
              report.revision,
            )
          : [];
        if (active)
          setState({
            loading: false,
            data: {
              capture,
              report,
              revisions,
              sources,
              jobs,
              validationRounds,
              isProvisional: report?.phase === "provisional",
            },
            error: null,
          });
      } catch (error) {
        if (active)
          setState({
            loading: false,
            data: null,
            error: normalizeError(error, "database"),
          });
      }
    };
    void getVaultDatabase()
      .then((database) => {
        if (!active) return;
        unsubscribe = database.subscriptions.subscribe((change) => {
          if (
            change.table === "captures" ||
            change.table === "reports" ||
            change.table === "validation-rounds" ||
            change.table === "sources" ||
            change.table === "jobs"
          )
            void load();
        });
        void load();
      })
      .catch((error) => {
        if (active)
          setState({
            loading: false,
            data: null,
            error: normalizeError(error, "database"),
          });
      });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [captureId, refreshToken, selectedRevision]);

  return { ...state, refresh };
}
