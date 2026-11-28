/**
 * @file use-backup.ts
 * @description Connects the Settings screen to backup operations and live durable job state.
 * @author Gurkirat Singh
 * @license MIT
 */

import { useEffect, useRef, useState } from "react";
import { normalizeError } from "../domain/errors";
import { bootAppRuntime } from "../runtime/app-runtime";
import type { BackupService } from "./service";

async function load(backup: BackupService) {
  const connection = await backup.store.connection();
  const status = connection
    ? await backup.store.status(connection.credentialVersion)
    : null;
  return { connection, status };
}

export function useBackup() {
  const [data, setData] = useState<Awaited<ReturnType<typeof load>> | null>(
    null,
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const working = useRef(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  function reload() {
    setError(null);
    setLoadAttempt((attempt) => attempt + 1);
  }

  useEffect(() => {
    let live = true;
    let unsubscribe: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let version = 0;
    const showError = (cause: unknown) => {
      if (live) setError(normalizeError(cause, "github-backup").message);
    };
    void bootAppRuntime()
      .then(({ backup, database }) => {
        if (!live) return;
        const refresh = () => {
          const requested = ++version;
          void load(backup)
            .then((next) => {
              if (live && requested === version) setData(next);
            })
            .catch(showError);
        };
        unsubscribe = database.subscriptions.subscribe((change) => {
          if (change.table !== "jobs" && change.table !== "backup-preferences")
            return;
          clearTimeout(timer);
          timer = setTimeout(refresh, 100);
        });
        refresh();
      })
      .catch(showError);
    return () => {
      live = false;
      clearTimeout(timer);
      unsubscribe?.();
    };
  }, [loadAttempt]);

  async function run(
    label: string,
    action: (backup: BackupService) => Promise<string | void>,
  ) {
    if (working.current) return;
    working.current = true;
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      const { backup, wake } = await bootAppRuntime();
      const message = await action(backup);
      setData(await load(backup));
      if (message) setNotice(message);
      wake();
    } catch (cause) {
      setError(normalizeError(cause, "github-backup").message);
    } finally {
      working.current = false;
      setBusy(null);
    }
  }

  return { data, busy, error, notice, run, reload };
}
