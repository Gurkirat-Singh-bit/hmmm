/**
 * @file android-notifications.ts
 * @description Android adapter for local idea reminders, processing alerts, and notification taps.
 * @author Gurkirat Singh
 * @license MIT
 */

import Constants, { ExecutionEnvironment } from "expo-constants";
import { AppState, Platform } from "react-native";

import type {
  NotificationEvent,
  NotificationPort,
  NotificationPreferences,
  RecordingPermission,
} from "@/features/domain/contracts";

import { readPreferences } from "@/features/onboarding/storage";

import {
  IDEA_REMINDER_CHANNEL,
  IDEA_REMINDER_EVENT,
  IDEA_REMINDER_PREVIEW,
  ideaReminderHour,
  ideaReminderPrompt,
  ideaReminderSchedule,
  isIdeaReminder,
  NOTIFICATION_CHANNEL,
  NOTIFICATION_DATA_KEYS,
  notificationDestination,
  notificationCopy,
  notificationIsEnabled,
} from "./config";
import { publishForegroundFeedback } from "./foreground-feedback";

type NotificationRouteHandler = (
  destination: NonNullable<ReturnType<typeof notificationDestination>>,
) => void;
type NotificationsModule = typeof import("expo-notifications");
type ChannelConfig = Readonly<{
  id: string;
  name: string;
  description: string;
}>;
let notificationApi: Promise<NotificationsModule> | undefined;
let reminderSync: Promise<unknown> = Promise.resolve();

/** Keeps Expo Go from importing an unavailable Android notification module. */
function canUseSystemNotifications() {
  return (
    Platform.OS === "android" &&
    Constants.executionEnvironment !== ExecutionEnvironment.StoreClient
  );
}

/** Loads the native notification API only inside an Android development or production build. */
async function loadNotifications(): Promise<NotificationsModule | null> {
  if (!canUseSystemNotifications()) return null;
  notificationApi ??= import("expo-notifications")
    .then((notifications) => {
      notifications.setNotificationHandler({
        handleNotification: async ({ request }) => {
          const preview = request.identifier === IDEA_REMINDER_PREVIEW;
          return {
            shouldShowBanner: preview,
            shouldShowList: preview,
            shouldPlaySound: preview,
            shouldSetBadge: false,
          };
        },
      });
      return notifications;
    })
    .catch((error) => {
      notificationApi = undefined;
      throw error;
    });
  return notificationApi;
}

/** Converts Expo permission status into the app's platform-neutral permission value. */
function permissionStatus(status: string): RecordingPermission | "provisional" {
  if (status === "granted") return "granted";
  if (status === "undetermined") return "undetermined";
  if (status === "provisional") return "provisional";
  return "denied";
}

/** Registers an Android channel before requesting permission or scheduling. */
async function ensureChannel(
  notifications: NotificationsModule,
  channel: ChannelConfig = NOTIFICATION_CHANNEL,
) {
  return notifications.setNotificationChannelAsync(channel.id, {
    name: channel.name,
    description: channel.description,
    importance: notifications.AndroidImportance.DEFAULT,
  });
}

/** Schedules system alerts in the background and publishes in-app feedback in the foreground. */
export const androidNotificationPort: NotificationPort = {
  async getPermission() {
    const notifications = await loadNotifications();
    if (!notifications) return "denied";
    return permissionStatus((await notifications.getPermissionsAsync()).status);
  },

  async requestPermission() {
    const notifications = await loadNotifications();
    if (!notifications) return "denied";
    await ensureChannel(notifications);
    return permissionStatus(
      (await notifications.requestPermissionsAsync()).status,
    );
  },

  async schedule(notificationId: string, event: NotificationEvent) {
    if (AppState.currentState === "active") {
      publishForegroundFeedback(event);
      return;
    }
    const notifications = await loadNotifications();
    if (!notifications) return;
    await ensureChannel(notifications);
    await notifications.scheduleNotificationAsync({
      identifier: notificationId,
      content: {
        ...notificationCopy(event),
        data: {
          [NOTIFICATION_DATA_KEYS.captureId]: event.captureId,
          [NOTIFICATION_DATA_KEYS.eventType]: event.type,
        },
      },
      trigger: { channelId: NOTIFICATION_CHANNEL.id },
    });
  },

  async cancel(notificationId: string) {
    const notifications = await loadNotifications();
    if (!notifications) return;
    await Promise.allSettled([
      notifications.cancelScheduledNotificationAsync(notificationId),
      notifications.dismissNotificationAsync(notificationId),
    ]);
  },
};

/** Dismisses processing alerts disabled by preferences, or all after idea deletion. */
export async function cancelPendingGenericNotifications(
  preferences?: NotificationPreferences,
) {
  const notifications = await loadNotifications();
  if (!notifications) return;
  const shouldRemove = ({
    content,
  }: import("expo-notifications").NotificationRequest) => {
    const type = content.data?.[NOTIFICATION_DATA_KEYS.eventType];
    return (
      (type === "processing-complete" || type === "processing-failed") &&
      (!preferences || !notificationIsEnabled(type, preferences))
    );
  };
  const [scheduled, presented] = await Promise.all([
    notifications.getAllScheduledNotificationsAsync(),
    notifications.getPresentedNotificationsAsync(),
  ]);
  await Promise.all([
    ...scheduled
      .filter(shouldRemove)
      .map(({ identifier }) =>
        notifications.cancelScheduledNotificationAsync(identifier),
      ),
    ...presented
      .filter(({ request }) => shouldRemove(request))
      .map(({ request }) =>
        notifications.dismissNotificationAsync(request.identifier),
      ),
  ]);
}

/** Checks both app-wide permission and the independent Android reminder channel. */
async function reminderDelivery(notifications: NotificationsModule) {
  const channel = await ensureChannel(notifications, IDEA_REMINDER_CHANNEL);
  return (
    (await notifications.getPermissionsAsync()).granted &&
    channel?.importance !== notifications.AndroidImportance.NONE
  );
}

/** Keeps initialization, settings edits, and full reset from overlapping native schedule writes. */
function queueReminderSync<T>(sync: () => Promise<T>): Promise<T> {
  const result = reminderSync.then(sync, sync);
  reminderSync = result;
  return result;
}

/** Builds lock-screen copy from the bundled prompt library only. */
function reminderContent(prompt: string, preview = false) {
  return {
    title: preview ? "Idea reminder preview" : "A moment for one idea",
    body: `${ideaReminderPrompt(prompt)} Tap to record a quick thought.`,
    data: { eventType: IDEA_REMINDER_EVENT, prompt },
  };
}

/**
 * Repairs the native schedule from saved preferences without requesting permission.
 * When disabling or rescheduling, removes obsolete alarms before creating new ones.
 */
export function syncIdeaReminders() {
  return queueReminderSync(async () => {
    const notifications = await loadNotifications();
    if (!notifications) return "unavailable";

    const { notifications: preferences } = await readPreferences();
    const plan = ideaReminderSchedule(
      preferences.ideaReminderHour,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
    const blocked = plan.length > 0 && !(await reminderDelivery(notifications));
    const desiredIds = new Set(plan.map(({ identifier }) => identifier));
    const scheduled = await notifications.getAllScheduledNotificationsAsync();
    for (const { identifier } of scheduled) {
      if (isIdeaReminder(identifier) && !desiredIds.has(identifier)) {
        await notifications.cancelScheduledNotificationAsync(identifier);
      }
    }
    if (plan.length === 0) {
      for (const {
        request,
      } of await notifications.getPresentedNotificationsAsync()) {
        if (isIdeaReminder(request.identifier)) {
          await notifications.dismissNotificationAsync(request.identifier);
        }
      }
    }

    // Keep alarms while muted so Android can resume delivery after settings change.
    const scheduledIds = new Set(scheduled.map(({ identifier }) => identifier));
    for (const { identifier, weekday, hour, prompt } of plan) {
      if (scheduledIds.has(identifier)) continue;
      await notifications.scheduleNotificationAsync({
        identifier,
        content: reminderContent(prompt),
        trigger: {
          type: notifications.SchedulableTriggerInputTypes.WEEKLY,
          channelId: IDEA_REMINDER_CHANNEL.id,
          weekday,
          hour,
          minute: 0,
        },
      });
    }
    return blocked ? "blocked" : plan.length ? "scheduled" : "off";
  });
}

/** Posts an immediate preview through the same native channel and tap destination. */
export function previewIdeaReminder() {
  return queueReminderSync(async () => {
    const notifications = await loadNotifications();
    if (!notifications || !(await reminderDelivery(notifications)))
      return false;
    const preferences = (await readPreferences()).notifications;
    if (ideaReminderHour(preferences.ideaReminderHour) === null) return false;
    await notifications.scheduleNotificationAsync({
      identifier: IDEA_REMINDER_PREVIEW,
      content: reminderContent(String(new Date().getDay()), true),
      trigger: { channelId: IDEA_REMINDER_CHANNEL.id },
    });
    return true;
  });
}

/** Consumes live and cold-start taps once, using only validated app destinations. */
export function registerNotificationResponseHandler(
  handler: NotificationRouteHandler,
) {
  let active = true;
  let remove: (() => void) | undefined;
  void loadNotifications()
    .then((notifications) => {
      if (!active || !notifications) return;
      let lastTap: { identifier: string; date: number } | undefined;
      const open = (
        response: import("expo-notifications").NotificationResponse,
      ) => {
        if (!active) return;
        notifications.clearLastNotificationResponse();
        if (
          response.actionIdentifier !== notifications.DEFAULT_ACTION_IDENTIFIER
        )
          return;
        const { date, request } = response.notification;
        const { identifier, content } = request;
        if (lastTap?.identifier === identifier && lastTap.date === date) return;
        lastTap = { identifier, date };
        const destination = notificationDestination(content.data);
        if (destination) handler(destination);
      };
      const subscription =
        notifications.addNotificationResponseReceivedListener(open);
      remove = () => subscription.remove();
      const previous = notifications.getLastNotificationResponse();
      if (previous) open(previous);
    })
    .catch(() => undefined);
  return () => {
    active = false;
    remove?.();
  };
}
