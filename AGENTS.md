# Hmmmidea repository instructions

Hmmmidea is a local-first Android app built with Expo. It opens into a voice recorder with pause, resume, supported live transcription, and recent captures. Local jobs turn a saved recording into a transcript and report. Users can find ideas in the Vault, review or edit the report, discuss it with their selected AI provider, and share it.

SQLite stores the vault and job state. App storage holds retained audio, and Android protected storage holds provider credentials. The app calls configured speech, AI, and search services directly for their respective tasks. GitHub Backup is optional. A Hmmmidea account or application backend is unnecessary.

Use [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for product and technical boundaries. Use [docs/Design.md](docs/Design.md) as the visual source of truth. The owner's product map defines the intended screens. The migrated prototype at `/home/khvalin/Desktop/Code`, when available, can help explain earlier behavior. Check any ideas from that prototype against the product map, this repository, and the design guide before reusing them.

## Working in the repository

1. Use Bun for package management and project commands. Use `bun add` to change dependencies. Avoid npm, npx, direct Node invocations, and manual dependency edits.
2. Follow the existing directory structure. Keep screens, feature logic, and configuration separate. Put shared constants in their own modules.
3. Follow the design guide and use Phosphor icons.
4. Handle loading, empty results, errors, denied permissions, and missing records. Keep the not-found path usable.
5. Prefer Expo or the existing implementation when it can do the job. Add a package only when the feature needs it.
6. Check whether the development server is already running before starting another.
7. Follow [docs/CONVENTIONS.md](docs/CONVENTIONS.md) for TypeScript, file headers, and checks.
