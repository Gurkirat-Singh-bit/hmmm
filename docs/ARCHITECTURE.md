# Hmmmidea product architecture

Hmmmidea is an Android app built with Expo. It saves an idea as soon as a recording ends and uses local jobs to turn it into a transcript and a report. The app uses the speech, AI, and search providers selected by the user. It has no required Hmmmidea account, application server, or hosted database.

## 1. Product goals

- Open directly into the recorder so the user can capture a thought quickly.
- Keep the original transcript and retained audio alongside the AI-generated report.
- Make saved ideas searchable and readable offline.
- Keep processing recoverable. Show pending work and errors with a way to retry.
- Keep provider choices visible. Make optional research and GitHub backup explicit.

Use the [design guide](Design.md) for the visual system and the [developer conventions](CONVENTIONS.md) for repository rules.

## 2. Main workflow

1. The user records an idea. They can pause or resume and see live text if their speech provider supports streaming.
2. On finish, the app saves the capture and schedules the remaining work in SQLite.
3. The speech provider supplies a transcript. The AI provider creates a title, summary, and report. When research is enabled, the report job can gather sources first.
4. The user opens the idea in the Vault. They can read the original words, review and edit the report, discuss it, or share it.

A saved capture can appear in the Vault while its report is still processing. Local jobs can resume after an interruption. Android controls when the process can run, so the app may need to reopen before a pending network request continues.

## 3. Product areas

### 3.1 Capture

Home contains the recorder and the three most recent ideas. The recording flow handles microphone permission, pause and resume, errors, and interrupted sessions. Live text is shown only for a provider that supports it. The saved recording can still be transcribed after capture.

### 3.2 Vault

The Vault searches titles, summaries, and transcripts on the device. Users can sort by time or title, star ideas, select ideas for supported share actions, and open reports as they finish processing. The Vault distinguishes an empty collection, a search with no matches, and an error.

### 3.3 Onboarding

Setup asks for speech and AI providers, models, and any required keys. It also offers a language preference and an optional research choice. The app can verify provider settings during setup. Microphone permission is requested in the recording flow. Settings lets the user change configuration or revisit onboarding.

### 3.4 Settings

Settings covers providers and models, language, the report system prompt, research, notifications, data export, data controls, privacy, help, and GitHub Backup. Provider keys and custom endpoints belong in the relevant setup screens and adapters. Credentials stay out of route parameters and ordinary logs.

#### Daily idea reminders

The user chooses a local time in **Settings → Notifications**. Android schedules one reminder per day with a bundled prompt that changes by weekday. Tapping the notification opens Capture with that prompt. The user starts the recording. A separate **Send test reminder** action previews the behavior.

Reminder text contains no recorded idea content. Android can delay or mute notifications. The app repairs missing schedules and adjusts for time zone changes when it starts or returns to the foreground. Deleting ideas keeps the reminder setting. A full reset clears it.

### 3.5 Idea Detail

An idea shows its transcript, retained audio when available, and a report with the gist, evidence, risks, and a next move. Some reports also include a verdict. Evidence can link to research sources. The app checks source URL structure and references. A cited source still needs to be read to confirm it supports a claim.

The user can edit a report, regenerate it, view report history, or share it as a PDF. Report changes create revisions. Regeneration preserves user-edited fields unless the user explicitly selects them for replacement. An unknown or deleted idea opens a missing-idea screen with a way back to the Vault.

#### Idea validation

Idea Detail can keep one open test per idea with a transcript, including ideas whose report generation failed. A round saves the selected assumption, how to check it, and what would change the user's decision. A user can look up source leads through the configured research provider, open the original source, or bring their own observation. Searches require research consent and send the selected assumption to the AI provider. Results and decisions are user-saved and remain available across report revisions. A round can close as **Not tested** without an observation. Closing a round lets the user start another with a revised assumption. Validation history is included in data exports and in GitHub Backup for report-ready ideas. [Idea validation research](./IDEA-VALIDATION.md)

### 3.6 Discuss

The Discuss list opens a thread for a saved idea. Each thread uses the idea transcript, the current report, and a bounded set of recent messages. The app stores messages locally and streams replies where supported. An interrupted reply can leave a readable partial response.

The AI can propose a report update. The user decides whether to apply it. Discuss requests use the configured AI provider without a web search tool. Existing messages are available offline.

## 4. Navigation

Expo Router maps files in `src/app` to screens. The four bottom destinations are Home, Vault, Discuss, and Settings.

| Route | Purpose |
| --- | --- |
| `/` | Capture and recent ideas |
| `/onboarding` | First-time setup and setup review |
| `/vault` and `/vault/[id]` | Idea list and detail |
| `/discuss` and `/discuss/[ideaId]` | Thread list and conversation |
| `/settings` | Configuration, help, and data controls |
| `/settings/providers`, `/settings/language`, and `/settings/system-prompt` | Speech and AI setup, language, and report instructions |
| `/settings/research` and `/settings/search-api` | Online search and the optional SerpApi key |
| `/settings/notifications` | Reminders and processing notifications |
| `/settings/export-data`, `/settings/data`, and `/settings/backup` | Export, delete or reset data, and back up or restore ideas |
| `/settings/how-to-use`, `/settings/faq`, `/settings/privacy`, and `/settings/about` | Product help and information |

Detail screens use stack navigation. `+not-found.tsx` handles unknown routes. The root layout checks setup before entering the main screens.

## 5. Runtime

Screens compose reusable components and call feature hooks or services. Those services use SQLite repositories, local audio storage, and provider adapters. Provider-specific request formats stay inside the adapters.

### Recording and report jobs

When a recording ends, the app saves the capture and queues the required jobs in one database transaction. The initial transcript may be provisional. File transcription can produce a final transcript, and report generation uses the matching transcript revision. Only a final report becomes the active revision.

The runner stores job status, attempts, delays, and errors in SQLite. A retry works on the existing capture. Stable request identifiers and revision checks protect against duplicate or stale writes. Recovery can requeue interrupted work when the app opens again.

### Discussions

A discussion stores the user message before calling the AI provider. The app saves the assistant reply or recoverable partial text. A proposed report update applies against the report revision it was based on, so the app can reject an update that would overwrite a newer revision.

## 6. Persistence and data model

| Data | Storage |
| --- | --- |
| Captures, transcripts, reports, validation rounds, sources, discussions, jobs, and preferences | SQLite |
| Retained recording files | The app's document directory |
| Speech, AI, search, and GitHub credentials | Expo SecureStore backed by Android protected storage |
| PDF and JSON exports | Files created for the Android share sheet |

Captures are the root records. Report revisions and their sources belong to one capture. Each capture keeps at most one open validation round, and completed rounds survive report regeneration. Messages, recording drafts, and durable jobs have their own records. Database migrations preserve existing data as the schema changes.

Deleting an idea removes its local records and queues audio cleanup. Deleting all ideas retains setup. A full reset also clears preferences and protected credentials. The app reports cleanup failures so the user can retry them.

### GitHub Backup

The optional backup mirrors ideas with a completed report to a private repository. The local vault remains the main copy. See the [README setup steps](../README.md#back-up-to-github) for the required token and repository permissions.

- Each backup stores a readable Markdown report and transcript with versioned restore data. Discussion is included by default. Audio upload is off by default.
- The app uses stable idea paths. It writes reports to `ideas/`, discussions to `threads/`, and retained recordings to `audio/`. It keeps unrelated repository files in place.
- A local sync job records changes, including new report revisions, title or star changes, and saved discussion messages when enabled. Backup jobs use a separate lane from transcription and reports. Offline and rate-limited jobs can resume later. Settings shows pending work, failures, and the last successful sync.
- Turning off discussion backup removes mirrored threads on reconciliation. Turning off audio backup stops future uploads and keeps audio that has already been backed up.
- Deleting an idea queues removal of its backed-up files from the current branch. Earlier versions can remain in Git history. Disconnecting or fully resetting the app keeps files already on GitHub.
- Restore adds missing ideas and skips existing local records. It can read a prior commit to recover an idea that was deleted. A previously deleted local idea restores as a new local copy. Restore reads the metadata written by Hmmmidea.

SQLite stores the repository identity, sync options, job snapshots, and file mappings. SecureStore holds the token. The backup checks repository privacy, uses an audio fingerprint to avoid uploading unchanged recordings, and retries GitHub write conflicts against the current remote state.

## 7. Provider boundaries

Hmmmidea talks directly to the configured providers. The speech adapter handles audio transcription. The AI adapter handles reports and discussions. The app checks the format of provider output before saving it so a bad response can surface as a recoverable error.

Report research has two routes:

- **AI-native search** uses the selected model's search tools and citation output. It requires a model that supports search.
- **SerpApi** sends one query generated by the AI model to SerpApi. Up to six selected Google results, including snippets and links, go back to the AI model for the report.

Research requires consent. A failed search reports the configured path's error so the user can fix it or change providers. Provider addresses, model capabilities, and request formats live in `src/features/provider`.

## 8. Security and privacy

- Audio and transcript content leave the device when the chosen provider needs them for the requested task. The provider's privacy and retention policy applies.
- Keys are stored separately from app data. API keys, local audio paths, and temporary data are excluded from exports. Keep provider keys and recorded content out of logs, issues, and screenshots.
- Custom provider endpoints and source links must use safe HTTPS URLs. SerpApi credentials are attached only inside the search adapter. The app must keep credential-bearing request URLs out of persisted errors and exports.
- GitHub Backup is opt-in and writes readable files. Repository access determines who can read them. Git history can retain prior versions.
- Local ownership gives the user control of the vault. A device or account with access to the stored data can still expose it.

## 9. Offline and background behavior

Users can record, browse, search, edit, and export local ideas during a network interruption. Remote transcription, report generation, discussion replies, research, model discovery, and GitHub backup need a connection.

Pending work is saved on the device. Keeping the app open or returning to it lets the runner resume where possible. An Android notification can remind the user or announce a completed job.

## 10. Source organization

| Directory | Responsibility |
| --- | --- |
| `src/app` | Route composition and navigation |
| `src/components` | Reusable UI |
| `src/features/capture` | Recording sessions, audio storage, and capture |
| `src/features/vault` and `src/features/discussion` | Idea reads, edits, and conversations |
| `src/features/jobs` and `src/features/runtime` | Job execution and app lifecycle |
| `src/features/provider` | Provider configuration, requests, and response parsing |
| `src/features/storage` | SQLite, migrations, repositories, and protected credentials |
| `src/features/backup` and `src/features/export` | GitHub backup and restore, PDF and JSON export |
| `src/features/onboarding`, `src/features/settings`, and `src/features/notifications` | Setup, preferences, reminders, and alerts |
| `src/constants` and `src/assets` | Design tokens and bundled assets |

## 11. What to verify when changing the app

Check the affected user flow, including interruption and retry. Keep tests focused on repository writes and migrations, provider parsing, stale revisions, and data deletion or export when those boundaries change. Use an actual Android device to verify microphone capture, notification delivery, and the native share sheet when changing those features. Run the appropriate [repository checks](CONVENTIONS.md#checks).
