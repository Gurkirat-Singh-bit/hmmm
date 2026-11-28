/**
 * @file notifications.test.js
 * @description Verifies notification privacy, reminder cadence, and safe tap routing.
 * @author Gurkirat Singh
 * @license MIT
 */

import { describe, expect, test } from "bun:test";

import {
  IDEA_REMINDER_EVENT,
  ideaReminderPrompt,
  ideaReminderSchedule,
  isIdeaReminder,
  notificationCaptureId,
  notificationDestination,
  notificationCopy,
  notificationIsEnabled,
} from "../src/features/notifications/config";

describe("notification configuration", () => {
  test("never puts captured idea content in notification copy", () => {
    const complete = notificationCopy({
      type: "processing-complete",
      captureId: "private-idea",
    });
    const failed = notificationCopy({
      type: "processing-failed",
      captureId: "private-idea",
    });
    expect(JSON.stringify([complete, failed])).not.toContain("private-idea");
  });

  test("applies master and category preferences", () => {
    expect(
      notificationIsEnabled("processing-complete", {
        enabled: true,
        reportReady: true,
        processingFailed: false,
      }),
    ).toBe(true);
    expect(
      notificationIsEnabled("processing-failed", {
        enabled: true,
        reportReady: true,
        processingFailed: false,
      }),
    ).toBe(false);
    expect(
      notificationIsEnabled("processing-complete", {
        enabled: false,
        reportReady: true,
        processingFailed: true,
      }),
    ).toBe(false);
  });

  test("accepts only a non-empty string capture id for routing", () => {
    expect(notificationCaptureId({ captureId: "capture-1" })).toBe("capture-1");
    expect(notificationCaptureId({ captureId: "" })).toBeNull();
    expect(notificationCaptureId({ captureId: 42 })).toBeNull();
  });
});

describe("daily idea reminder configuration", () => {
  test("keeps old preferences off and rejects unsupported hours", () => {
    for (const hour of [undefined, null, "19", 25, 15, NaN]) {
      expect(ideaReminderSchedule(hour, "Asia/Kolkata")).toEqual([]);
    }
  });

  test("plans exactly one distinct prompt per day in local time", () => {
    const evening = ideaReminderSchedule(19, "Asia/Kolkata");
    const morning = ideaReminderSchedule(9, "Asia/Kolkata");
    const travel = ideaReminderSchedule(19, "America/New_York");

    expect(evening.map(({ weekday }) => weekday)).toEqual([
      1, 2, 3, 4, 5, 6, 7,
    ]);
    expect(evening.every(({ hour }) => hour === 19)).toBe(true);
    expect(
      new Set(evening.map(({ prompt }) => ideaReminderPrompt(prompt))).size,
    ).toBe(7);
    expect(evening.every(({ identifier }) => isIdeaReminder(identifier))).toBe(
      true,
    );
    expect(evening.map(({ identifier }) => identifier)).not.toEqual(
      morning.map(({ identifier }) => identifier),
    );
    expect(evening.map(({ identifier }) => identifier)).not.toEqual(
      travel.map(({ identifier }) => identifier),
    );
  });

  test("routes only bundled reminder prompts and preserves report deep links", () => {
    expect(notificationDestination(undefined)).toBeNull();
    expect(notificationDestination(null)).toBeNull();
    expect(
      notificationDestination({ eventType: IDEA_REMINDER_EVENT, prompt: "2" }),
    ).toEqual({
      kind: "reminder",
      prompt: "2",
    });
    expect(
      notificationDestination({
        eventType: IDEA_REMINDER_EVENT,
        prompt: "https://example.com",
        captureId: "ignored",
      }),
    ).toBeNull();
    expect(
      notificationDestination({
        eventType: "processing-complete",
        captureId: "capture-1",
      }),
    ).toEqual({ kind: "capture", captureId: "capture-1" });
  });
});
