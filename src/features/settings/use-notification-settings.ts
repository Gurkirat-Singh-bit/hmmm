/**
 * @file use-notification-settings.ts
 * @description Controls saved notification preferences and Android reminder status.
 * @author Gurkirat Singh
 * @license MIT
 */

import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import type { NotificationPreferences } from "@/features/domain/contracts";
import {
  androidNotificationPort,
  cancelPendingGenericNotifications,
  previewIdeaReminder,
  syncIdeaReminders,
} from "@/features/notifications/android-notifications";
import { ideaReminderHour } from "@/features/notifications/config";
import {
  readPreferences,
  saveNotificationPreferences,
} from "@/features/onboarding/storage";

type ReminderStatus = Awaited<ReturnType<typeof syncIdeaReminders>> | "error";

const reminderFeedback: Partial<Record<ReminderStatus, string>> = {
  blocked: "Allow idea reminders in Android notification settings.",
  error:
    "Could not update the Android reminder schedule. Try sending a preview.",
  unavailable: "Idea reminders require an installed Android build of Hmmmidea.",
};

/** Loads saved preferences and reports whether Android can deliver the reminders. */
export function useNotificationSettings() {
  const [preferences, setPreferences] =
    useState<NotificationPreferences | null>(null);
  const [reminderStatus, setReminderStatus] = useState<ReminderStatus | null>(
    null,
  );
  const [message, setMessage] = useState<string | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const saved = (await readPreferences()).notifications;
        if (active && !busy.current) setPreferences(saved);
      } catch {
        if (active && !busy.current)
          setMessage("Could not load notification settings.");
      }
      const status = await syncIdeaReminders().catch(() => "error" as const);
      if (active && !busy.current) setReminderStatus(status);
    };
    void Promise.resolve().then(refresh);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active" && !busy.current) void refresh();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  /** Prevents concurrent actions while permission dialogs and native writes are pending. */
  const run = async (action: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setMessage(null);
    setPermissionDenied(false);
    try {
      await action();
    } catch {
      setMessage("Could not update notification settings. Try again.");
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  const allowNotifications = async () => {
    const permission = await androidNotificationPort.requestPermission();
    if (permission === "granted" || permission === "provisional") return true;
    setPermissionDenied(true);
    setMessage(
      "Allow Hmmmidea notifications in Android settings, then try again.",
    );
    return false;
  };

  const save = async (next: NotificationPreferences) => {
    await saveNotificationPreferences(next);
    setPreferences(next);
  };

  const updateProcessing = (change: Partial<NotificationPreferences>) =>
    run(async () => {
      if (!preferences || (change.enabled && !(await allowNotifications())))
        return;
      const next = { ...preferences, ...change };
      await save(next);
      await cancelPendingGenericNotifications(next);
    });

  const setReminderHour = (hour: number | null) =>
    run(async () => {
      if (!preferences) return;
      if (
        hour !== null &&
        ideaReminderHour(preferences.ideaReminderHour) === null &&
        !(await allowNotifications())
      )
        return;
      await save({ ...preferences, ideaReminderHour: hour });
      setReminderStatus(
        await syncIdeaReminders().catch(() => "error" as const),
      );
    });

  const sendPreview = () =>
    run(async () => {
      const status = await syncIdeaReminders().catch(() => "error" as const);
      setReminderStatus(status);
      if (status !== "scheduled") return;
      if (await previewIdeaReminder()) {
        setMessage(
          "Preview sent. Tap it in the notification tray to open Capture.",
        );
      } else {
        setReminderStatus("blocked");
      }
    });

  return {
    message:
      message ??
      (reminderStatus ? reminderFeedback[reminderStatus] : undefined),
    permissionHelp: permissionDenied || reminderStatus === "blocked",
    preferences,
    reminderStatus,
    saving,
    sendPreview,
    setMessage,
    setReminderHour,
    updateProcessing,
  };
}
