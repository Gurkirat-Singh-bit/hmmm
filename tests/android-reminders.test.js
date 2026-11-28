/**
 * @file android-reminders.test.js
 * @description Exercises reminder reconciliation and tap handling against the Android API boundary.
 * @author Gurkirat Singh
 * @license MIT
 */

import { beforeEach, describe, expect, mock, test } from "bun:test";

const processingAlert = {
  identifier: "report-1",
  content: {
    data: { eventType: "processing-complete", captureId: "capture-1" },
  },
};
const scheduled = new Map();
const presented = new Map();
let savedHour;
let permissionGranted;
let channelImportance;
let lastResponse;
let listener;

mock.module("react-native", () => ({
  Platform: { OS: "android" },
  AppState: {},
}));
mock.module("expo-constants", () => ({
  default: { executionEnvironment: "standalone" },
  ExecutionEnvironment: { StoreClient: "storeClient" },
}));
mock.module("@/features/onboarding/storage", () => ({
  readPreferences: async () => ({
    notifications: { ideaReminderHour: savedHour },
  }),
}));
mock.module("expo-notifications", () => ({
  AndroidImportance: { DEFAULT: 3, NONE: 0 },
  DEFAULT_ACTION_IDENTIFIER: "default",
  SchedulableTriggerInputTypes: { WEEKLY: "weekly" },
  setNotificationHandler: () => {},
  setNotificationChannelAsync: async () => ({ importance: channelImportance }),
  getPermissionsAsync: async () => ({ granted: permissionGranted }),
  getAllScheduledNotificationsAsync: async () => [...scheduled.values()],
  getPresentedNotificationsAsync: async () => [...presented.values()],
  cancelScheduledNotificationAsync: async (id) => scheduled.delete(id),
  dismissNotificationAsync: async (id) => presented.delete(id),
  scheduleNotificationAsync: async (request) => {
    if (request.trigger.type === "weekly")
      scheduled.set(request.identifier, request);
    else presented.set(request.identifier, { date: 1, request });
    return request.identifier;
  },
  addNotificationResponseReceivedListener: (handler) => {
    listener = handler;
    return { remove: () => (listener = undefined) };
  },
  getLastNotificationResponse: () => lastResponse,
  clearLastNotificationResponse: () => (lastResponse = undefined),
}));

const {
  cancelPendingGenericNotifications,
  previewIdeaReminder,
  registerNotificationResponseHandler,
  syncIdeaReminders,
} = await import("../src/features/notifications/android-notifications");

beforeEach(() => {
  savedHour = 19;
  permissionGranted = true;
  channelImportance = 3;
  lastResponse = undefined;
  scheduled.clear();
  presented.clear();
});

describe("Android idea reminder lifecycle", () => {
  test("repairs missing alarms, replaces old times, and leaves processing alerts alone", async () => {
    scheduled.set(processingAlert.identifier, processingAlert);
    expect(await syncIdeaReminders()).toBe("scheduled");
    expect(scheduled.size).toBe(8);
    const firstSchedule = [...scheduled.values()].slice(1);
    scheduled.delete(firstSchedule[0].identifier);
    await Promise.all([syncIdeaReminders(), syncIdeaReminders()]);
    expect(scheduled.size).toBe(8);
    expect(scheduled.get(firstSchedule[1].identifier)).toBe(firstSchedule[1]);

    savedHour = 9;
    await syncIdeaReminders();
    const morning = [...scheduled.values()].slice(1);
    expect(morning.map(({ trigger }) => trigger.hour)).toEqual(
      Array(7).fill(9),
    );
    expect(
      morning.every(({ trigger }) => trigger.channelId === "idea-reminders"),
    ).toBe(true);
    expect(
      firstSchedule.every(({ identifier }) => !scheduled.has(identifier)),
    ).toBe(true);

    await cancelPendingGenericNotifications({
      enabled: true,
      reportReady: true,
      processingFailed: true,
    });
    expect(scheduled.size).toBe(8);
    expect(await previewIdeaReminder()).toBe(true);
    presented.set(processingAlert.identifier, { request: processingAlert });
    await cancelPendingGenericNotifications();
    expect(scheduled.size).toBe(7);
    expect(presented.size).toBe(1);
    scheduled.set(processingAlert.identifier, processingAlert);
    savedHour = null;
    expect(await syncIdeaReminders()).toBe("off");
    expect([...scheduled.values()]).toEqual([processingAlert]);
    expect(presented.size).toBe(0);
  });

  test("reports a blocked Android channel or permission and preserves the recurrence", async () => {
    await syncIdeaReminders();
    channelImportance = 0;
    expect(await syncIdeaReminders()).toBe("blocked");
    expect(scheduled.size).toBe(7);
    expect(await previewIdeaReminder()).toBe(false);

    channelImportance = 3;
    permissionGranted = false;
    expect(await syncIdeaReminders()).toBe("blocked");
    permissionGranted = true;
    expect(await syncIdeaReminders()).toBe("scheduled");
    expect(scheduled.size).toBe(7);
  });

  test("consumes a cold-start preview tap once and handles subsequent report taps", async () => {
    await previewIdeaReminder();
    const [notification] = presented.values();
    const response = { actionIdentifier: "default", notification };
    lastResponse = response;
    const handler = mock();
    const unregister = registerNotificationResponseHandler(handler);
    try {
      await Bun.sleep(0);
      const prompt = notification.request.content.data.prompt;
      expect(handler).toHaveBeenCalledWith({ kind: "reminder", prompt });
      expect(lastResponse).toBeUndefined();
      listener(response);
      expect(handler).toHaveBeenCalledTimes(1);
      listener({
        actionIdentifier: "default",
        notification: { date: 2, request: processingAlert },
      });
      expect(handler).toHaveBeenLastCalledWith({
        kind: "capture",
        captureId: "capture-1",
      });
    } finally {
      unregister();
    }
    expect(listener).toBeUndefined();
  });
});
