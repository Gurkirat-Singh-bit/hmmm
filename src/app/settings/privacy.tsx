/**
 * @file privacy.tsx
 * @description Settings route containing the plain-language privacy policy.
 * @author Gurkirat Singh
 * @license MIT
 */

import { StyleSheet, Text, View } from "react-native";
import { SettingsSubpage } from "@/components/settings/SettingsSubpage";
import { colors, onboardingFonts } from "@/constants/theme";

const sections = [
  [
    "Local by default",
    "Your ideas, reports, and job state are stored on your device. Hmmmidea does not require an application account or backend.",
  ],
  [
    "Provider requests",
    "Source audio is sent directly to the speech provider you configure for transcription. Transcripts are sent directly to the AI provider for reports and discussion. If you choose SerpApi research, a derived query goes directly to SerpApi and selected result snippets and links then go to your AI provider. Their own privacy terms apply.",
  ],
  [
    "Protected credentials",
    "Provider API keys are stored using your operating system’s protected keychain or keystore and are excluded from data exports.",
  ],
  [
    "GitHub Backup",
    "If enabled, Hmmmidea sends reports, transcripts, and saved validation history over HTTPS to your private GitHub repository. Discussion is included by default. Source audio is optional. GitHub holds readable files and Git history can retain deleted ideas. Your token is kept in Android protected storage and excluded from exports. Disconnect in Settings to stop backup, and revoke the token in your GitHub account settings.",
  ],
  [
    "Research consent",
    "Research runs only after you explicitly allow it. Report research shares relevant transcript context with your AI provider. When you request a search for a validation test, it shares the selected assumption. With SerpApi, the search provider receives one derived query. Hmmmidea never switches paths after a failure.",
  ],
  [
    "SerpApi retention",
    "SerpApi states that standard search data may be retained for 31 days. Its ZeroTrace non-retention mode is available only on Enterprise plans. Check SerpApi’s current terms before enabling external research.",
  ],
  [
    "Your control",
    "You can export non-secret data, turn background completion alerts on or off, delete all ideas while keeping setup, or fully reset the app.",
  ],
  [
    "What Hmmmidea does not collect",
    "The initial architecture has no Hmmmidea account, advertising profile, analytics requirement, or application server receiving your idea library.",
  ],
  [
    "Audio and generated content",
    "Source audio is retained in the app’s local filesystem until you delete its idea or reset the app. Transcripts, reports, discussion messages, and processing state live in the local database.",
  ],
  [
    "Network boundaries",
    "Only the content needed for a requested transcription, analysis, research, or discussion is sent to the provider you selected. Optional GitHub Backup sends the content described above. Hmmmidea does not proxy those requests through its own backend or silently fall back to another search provider.",
  ],
  [
    "Deletion and retention",
    "Local content remains on the device until you delete it or remove the app’s data. Provider-side retention is controlled by the provider’s own terms and settings.",
  ],
  [
    "Exports",
    "Exports intentionally omit provider API keys. Review exported content before sharing it because it may contain your profile name, provider choices, models, or future idea content you select.",
  ],
] as const;
export default function PrivacyScreen() {
  return (
    <SettingsSubpage
      supporting="A concise explanation of what leaves your device and what does not."
      title="Privacy policy"
    >
      <View style={styles.list}>
        {sections.map(([title, body]) => (
          <View key={title} style={styles.section}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.body}>{body}</Text>
          </View>
        ))}
      </View>
    </SettingsSubpage>
  );
}

const styles = StyleSheet.create({
  list: { gap: 22 },
  section: { gap: 7 },
  title: {
    color: colors.ink,
    fontFamily: onboardingFonts.displaySemiBold,
    fontSize: 18,
  },
  body: {
    color: colors.inkMuted,
    fontFamily: onboardingFonts.bodyRegular,
    fontSize: 14,
    lineHeight: 21,
  },
});
