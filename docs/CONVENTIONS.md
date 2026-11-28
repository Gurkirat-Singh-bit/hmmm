# Hmmmidea developer conventions

Read the [architecture guide](ARCHITECTURE.md) for product and data flows. Use the [design guide](Design.md) for screens and components.

## Tools and dependencies

Use Bun to install packages and run commands. Use `bun install` for the existing dependencies and `bun add <package>` to add one. Keep dependency changes in sync with the lockfile through Bun. The project commands use Bun in place of npm, npx, and direct Node invocations.

Prefer the platform and existing project code before adding a dependency. Check whether the package solves a problem that needs its own dependency. Reuse a running Expo development server when one is already available.

## Code organization

- Use strict TypeScript in `src/`. Import from `src/` using the `@/` alias when useful. Tests and tooling in `tests/` and `scripts/` use JavaScript.
- Compose screens and navigation in `src/app`. Put shared UI in `src/components` and feature logic, database queries, provider requests, and export generation in `src/features`.
- Keep shared tokens in `src/constants`. Keep provider settings and prompts in their feature modules.
- Use Phosphor icons. Account for loading, empty results, errors, denied permissions, and missing records in affected user flows.
- Keep changes focused and follow the existing directory structure.

## File headers

Every source and test file needs a file-level JSDoc block. Use the actual filename and a short description that explains the module's purpose.

```ts
/**
 * @file Example.ts
 * @description Loads the saved preferences for the settings screen.
 * @author Gurkirat Singh
 * @license MIT
 */
```

## Checks

Use these commands to check code changes before opening a pull request. Run the relevant Android flow on a development build when touching native recording, notifications, or sharing.

```sh
bun run typecheck
bun run lint
bun test
bun run format:check
bun run docs:audit
```

Use `bun run format` to apply Prettier formatting. Run `bunx expo-doctor` when investigating Expo dependencies or preparing an Android build. For documentation changes, review the diff, check the links, and confirm that commands and screen names match the project.
