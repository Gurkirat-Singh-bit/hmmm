/**
 * @file config.ts
 * @description Android channel metadata, generic notification copy, and preference filtering rules.
 * @author Gurkirat Singh
 * @license MIT
 */

import type {
  NotificationEvent,
  NotificationPreferences,
} from "@/features/domain/contracts";

export const NOTIFICATION_CHANNEL = {
  id: "idea-processing",
  name: "Idea processing",
  description:
    "Generic completion and failure alerts for background idea processing.",
} as const;

export const NOTIFICATION_DATA_KEYS = {
  captureId: "captureId",
  eventType: "eventType",
  prompt: "prompt",
} as const;

/** Returns generic copy that never reveals user content on the lock screen. */
export function notificationCopy(event: NotificationEvent) {
  return event.type === "processing-complete"
    ? {
        title: "Your idea is ready",
        body: "Open Hmmmidea to review the report.",
      }
    : {
        title: "An idea needs attention",
        body: "Open Hmmmidea to retry processing.",
      };
}

/** Reports whether a queued or presented app notification still matches current preferences. */
export function notificationIsEnabled(
  eventType: unknown,
  preferences: NotificationPreferences,
) {
  if (!preferences.enabled) return false;
  if (eventType === "processing-complete") return preferences.reportReady;
  if (eventType === "processing-failed") return preferences.processingFailed;
  return false;
}

/** Reads a safe capture id from notification response data. */
export function notificationCaptureId(
  data: Record<string, unknown> | undefined,
) {
  const value = data?.[NOTIFICATION_DATA_KEYS.captureId];
  return typeof value === "string" && value.length > 0 ? value : null;
}

export const IDEA_REMINDER_CHANNEL = {
  id: "idea-reminders",
  name: "Idea reminders",
  description: "One idea prompt at your chosen time each day.",
} as const;
export const IDEA_REMINDER_EVENT = "idea-reminder";
export const IDEA_REMINDER_PREVIEW = "idea-reminder:preview";
export const IDEA_REMINDER_TIMES = [
  { hour: 9, label: "9 AM" },
  { hour: 13, label: "1 PM" },
  { hour: 19, label: "7 PM" },
] as const;
export const DEFAULT_IDEA_REMINDER_HOUR = 19;

const ideaPrompts = [
  "What could you try a different way this week?",
  "What took longer than it should today?",
  "What did someone do today that you could borrow?",
  "What two things you noticed today could work together?",
  "What did you wish existed today?",
  "What small annoyance could you make easier?",
  "What unfinished thought would you like to pick up again?",
] as const;

/** Treats missing or unsupported saved hours as an off preference. */
export function ideaReminderHour(value: unknown) {
  return IDEA_REMINDER_TIMES.find(({ hour }) => hour === value)?.hour ?? null;
}

/** Resolves a known prompt for Capture without displaying external route text. */
export function ideaReminderPrompt(value: unknown): string | undefined {
  return typeof value === "string" && /^[0-6]$/.test(value)
    ? ideaPrompts[Number(value)]
    : undefined;
}

/** Returns one recurring Android trigger per weekday, each with its own prompt. */
export function ideaReminderSchedule(hour: unknown, timeZone: string) {
  const localHour = ideaReminderHour(hour);
  if (localHour === null) return [];
  return ideaPrompts.map((_, index) => ({
    identifier: `idea-reminder:v1:${localHour}:${timeZone}:${index + 1}`,
    weekday: index + 1,
    hour: localHour,
    prompt: String(index),
  }));
}

/** Distinguishes app-owned reminders from processing alerts and other notifications. */
export function isIdeaReminder(identifier: string) {
  return identifier.startsWith("idea-reminder:");
}

/** Reads the notification destination from known app payload fields. */
export function notificationDestination(data?: Record<string, unknown> | null) {
  if (!data) return null;
  if (data[NOTIFICATION_DATA_KEYS.eventType] === IDEA_REMINDER_EVENT) {
    const prompt = data[NOTIFICATION_DATA_KEYS.prompt];
    return typeof prompt === "string" && ideaReminderPrompt(prompt)
      ? ({ kind: "reminder", prompt } as const)
      : null;
  }
  const captureId = notificationCaptureId(data);
  return captureId ? ({ kind: "capture", captureId } as const) : null;
}
