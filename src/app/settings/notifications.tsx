/**
 * @file notifications.tsx
 * @description Settings for daily idea reminders and background processing alerts.
 * @author Gurkirat Singh
 * @license MIT
 */

import { CheckIcon } from "phosphor-react-native";
import {
  Linking,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";

import { SettingsSubpage } from "@/components/settings/SettingsSubpage";
import { colors, onboardingFonts, radii } from "@/constants/theme";
import {
  DEFAULT_IDEA_REMINDER_HOUR,
  IDEA_REMINDER_TIMES,
  ideaReminderHour,
} from "@/features/notifications/config";
import { useNotificationSettings } from "@/features/settings/use-notification-settings";
/** Lets users pick a daily cue and verify it through the Android notification tray. */
export default function NotificationSettingsScreen() {
  const settings = useNotificationSettings();
  const { preferences, saving, reminderStatus } = settings;
  const reminderHour = ideaReminderHour(preferences?.ideaReminderHour);
  const disabled = saving || !preferences;
  const scheduled = reminderStatus === "scheduled";
  const openAndroidSettings = () => {
    void Linking.openSettings().catch(() => {
      settings.setMessage(
        "Open Hmmmidea’s notification settings from Android Settings.",
      );
    });
  };

  return (
    <SettingsSubpage
      supporting="Choose when Hmmmidea prompts you to think of an idea, and which processing updates to receive."
      title="Notifications"
    >
      <View style={styles.section}>
        <View style={styles.options}>
          <PreferenceSwitch
            description="Get one question around your chosen time. Tap it to open the recorder."
            disabled={disabled || reminderStatus === "unavailable"}
            label="Daily idea reminder"
            onValueChange={(enabled) =>
              void settings.setReminderHour(
                enabled ? DEFAULT_IDEA_REMINDER_HOUR : null,
              )
            }
            value={reminderHour !== null}
          />
          {reminderHour !== null ? (
            <View style={styles.reminderOptions}>
              <Text style={styles.description}>Reminder time · local time</Text>
              <View accessibilityRole="radiogroup" style={styles.times}>
                {IDEA_REMINDER_TIMES.map(({ hour, label }) => {
                  const checked = reminderHour === hour;
                  return (
                    <Pressable
                      accessibilityLabel={label}
                      accessibilityRole="radio"
                      accessibilityState={{ checked, disabled }}
                      disabled={disabled}
                      key={hour}
                      onPress={() => void settings.setReminderHour(hour)}
                      style={({ pressed }) => [
                        styles.button,
                        checked && styles.selected,
                        pressed && styles.pressed,
                      ]}
                    >
                      {checked ? (
                        <CheckIcon color={colors.ink} size={16} />
                      ) : null}
                      <Text style={styles.label}>{label}</Text>
                    </Pressable>
                  );
                })}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{
                  disabled: disabled || reminderStatus === "unavailable",
                }}
                disabled={disabled || reminderStatus === "unavailable"}
                onPress={() => void settings.sendPreview()}
                style={({ pressed }) => [
                  styles.button,
                  styles.preview,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.label}>
                  {scheduled
                    ? "Send test reminder"
                    : "Retry and send test reminder"}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </View>
        {settings.message ? (
          <Text accessibilityLiveRegion="polite" style={styles.message}>
            {settings.message}
          </Text>
        ) : null}
        {settings.permissionHelp ? (
          <Pressable
            accessibilityRole="button"
            onPress={openAndroidSettings}
            style={({ pressed }) => [
              styles.button,
              styles.preview,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.label}>Open Android settings</Text>
          </Pressable>
        ) : null}
      </View>
      <View style={styles.section}>
        <View style={styles.options}>
          <PreferenceSwitch
            description="Get a generic alert when processing finishes in the background."
            disabled={disabled}
            label="Background completion alerts"
            onValueChange={(enabled) =>
              void settings.updateProcessing({ enabled })
            }
            value={preferences?.enabled ?? false}
          />
          <PreferenceSwitch
            description="Tell you when a report is ready."
            disabled={disabled || !preferences?.enabled}
            label="Report ready"
            onValueChange={(reportReady) =>
              void settings.updateProcessing({ reportReady })
            }
            value={preferences?.reportReady ?? true}
          />
          <PreferenceSwitch
            description="Tell you when processing needs attention."
            disabled={disabled || !preferences?.enabled}
            label="Processing failed"
            onValueChange={(processingFailed) =>
              void settings.updateProcessing({ processingFailed })
            }
            value={preferences?.processingFailed ?? true}
          />
        </View>
        <Text style={styles.description}>
          Notifications keep your idea titles, transcripts, and recordings
          private.
        </Text>
      </View>
    </SettingsSubpage>
  );
}

/** Pairs a native switch with a visible label and screen reader hint. */
function PreferenceSwitch({
  description,
  disabled,
  label,
  onValueChange,
  value,
}: {
  description: string;
  disabled: boolean;
  label: string;
  onValueChange(enabled: boolean): void;
  value: boolean;
}) {
  return (
    <View style={styles.preferenceRow}>
      <View style={styles.copy}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.description}>{description}</Text>
      </View>
      <Switch
        accessibilityLabel={label}
        accessibilityHint={description}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onValueChange={onValueChange}
        trackColor={{ false: colors.lineStrong, true: colors.primary }}
        value={value}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 10, marginBottom: 24 },
  reminderOptions: { gap: 10, paddingVertical: 14 },
  times: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  button: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceMuted,
  },
  selected: { backgroundColor: colors.primary },
  preview: { alignSelf: "flex-start" },
  pressed: { opacity: 0.65 },
  copy: { flex: 1, gap: 3 },
  label: {
    color: colors.ink,
    fontFamily: onboardingFonts.bodySemiBold,
    fontSize: 15,
  },
  description: {
    color: colors.inkMuted,
    fontFamily: onboardingFonts.bodyRegular,
    fontSize: 12,
    lineHeight: 17,
  },
  options: {
    gap: 1,
    paddingHorizontal: 16,
    borderRadius: radii.large,
    backgroundColor: colors.canvas,
  },
  preferenceRow: {
    minHeight: 58,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  message: {
    color: colors.ink,
    fontFamily: onboardingFonts.bodyMedium,
    fontSize: 12,
  },
});
