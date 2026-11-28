# Hmmmidea

Hmmmidea is an Android app for capturing ideas by voice. Open it, record a thought, and come back to a searchable report with the gist, risks, and a suggested next step.

![Hmmmidea's recording screen](src/assets/screenshots/hero.png)

## What you can do

- **Record an idea.** Start from Home, pause or resume when needed, and see live text with a supported speech provider. Your three most recent ideas are on Home.
- **Find and refine it.** Search the Vault by title, summary, or transcript. Star useful ideas, review the original words, edit a report, or ask follow-up questions in Discuss.
- **Test what matters.** Under **Validate this idea**, pick the assumption that would most change your decision. Check it against a source, record your own observation, and save the outcome so the idea's history builds up over time.
- **Look up sources.** Enable online search when you want cited research in reports. Open the sources to check what they support.
- **Share or back up your work.** Share a report as a PDF, export your data as JSON, or connect a private GitHub repository to back up and restore ideas.
- **Set a daily reminder.** Pick a time in **Settings → Notifications** if you want a prompt to capture a thought.

## What you need

- An Android device running Hmmmidea. If an APK is available for your version, you can download it from [GitHub Releases](https://github.com/Gurkirat-Singh-bit/hmmm/releases). Contributors who need to run from source can follow [Development setup](#development-setup).
- A speech-to-text provider and an AI provider, with the API keys their services require. The speech provider transcribes your recording. The AI provider writes reports and powers Discuss. You choose both during setup.
- Internet access for transcription, AI reports, new discussion replies, web research, and GitHub backup. You can still browse saved ideas offline.

For a first setup, use **Deepgram** if you want to see the words appear as you speak. For reports, start with a supported AI provider you already have access to. The app starts its provider selection with Deepgram and OpenRouter. Start with **No search** if you just want reports from your own words. Add AI-native search when your chosen model supports it, or choose **SerpApi** if you want to use a separate Google search service. SerpApi needs its own key. [Provider choices](src/features/onboarding/provider-config.ts)

## How to use it

1. Open the app and finish setup. You can change providers and models later in **Settings → Providers & models**.
2. Tap record on **Home** and allow microphone access when prompted. Speak naturally, then finish the recording to save it.
3. Open the idea in **Vault**. Hmmmidea queues transcription and report generation. If Android suspends the app or you lose connectivity, reopen it to let pending work resume. A failed job can be retried from the idea page.
4. Read or edit the report, use **Discuss this idea** for follow-up questions, or share a PDF. Use **Settings → Online search** to include web research in new reports. You can regenerate an existing report after enabling it.
5. When a report's next move points to something worth checking, open **Validate this idea** on the idea page. Choose how you'll test it, look up source leads with your research provider or use your own observation, and save the outcome and your decision. Closing a round lets you start another with a revised assumption, and validation history is included in exports and GitHub backup.

Your vault lives on your device. Hmmmidea sends audio or text directly to the providers you configure when a task needs them. It keeps API keys in Android's protected storage and excludes them from data exports. A Hmmmidea account is unnecessary. [Storage and network boundaries](docs/ARCHITECTURE.md#8-security-and-privacy)

### Back up to GitHub

1. Create a **private** GitHub repository and a fine-grained personal access token for that repository with **Contents: Read and write**. [GitHub token guide](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)
2. In **Settings → GitHub Backup**, enter the repository and token, then tap **Verify and connect**. The first sync backs up ideas that have a finished report.
3. To recover missing ideas on a device, connect to the same repository and choose **Restore ideas**. To recover a deleted idea, use **Restore from Git history** with the full commit SHA from before the deletion.

GitHub stores readable Markdown. Backups include the report, transcript, and validation history. Discussion is included by default, and audio uploads are optional. Old versions can remain in Git history after deletion. [Backup and restore behavior](docs/ARCHITECTURE.md#github-backup)

## Development setup

Use a physical Android phone if you want to check microphone behavior. Install Bun and set up the Android SDK and Java environment for Expo. Hmmmidea uses native recording code, so use an Android development build for the full app. [Bun installation](https://bun.sh/docs/installation), [Expo Android setup](https://docs.expo.dev/workflow/android-studio-emulator/), [Expo local development guide](https://docs.expo.dev/guides/local-app-development/)

From the repository root, install dependencies, then install and run the app on a connected Android device or emulator.

```sh
bun install
bun run android
```

Once the development build is installed, use `bun run start` to start the Metro server for JavaScript and TypeScript changes. Check for an existing server first to avoid starting a second one. A documentation change only needs a diff and link check.

## Contributing

Bug reports, documentation fixes, and improvements to capture or recovery are welcome.

1. For a bug, include your Android version, what you expected, and steps to reproduce it. Keep API keys, private recordings, and transcripts out of issues. [Open an issue](https://github.com/Gurkirat-Singh-bit/hmmm/issues)
2. For a code or documentation change, make a focused branch from the branch you plan to open your pull request against. In the PR, explain what changed and how you checked it.
3. For code changes, run `bun test`, `bun run typecheck`, and `bun run lint`. For UI changes, include an Android screenshot or a short recording if practical. See the full checklist in the [developer conventions](docs/CONVENTIONS.md#checks).

Routes live in `src/app`, reusable UI in `src/components`, and feature logic in `src/features`. Start with the [architecture guide](docs/ARCHITECTURE.md) for data and provider flows or the [design guide](docs/Design.md) for UI changes.

## License

[MIT](LICENSE)
