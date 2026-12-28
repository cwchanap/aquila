# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Development Commands

### Start Development

- `bun dev` - Start web app (port 5090), desktop app via Turbo
- `bun dev:web` - Start Astro web app only on port 5090
- `bun dev:db` - Prints a reminder that Prisma Postgres is managed remotely (no local DB to start)

### Database Operations

- `bun drizzle:generate` - Generate SQL migrations from the Drizzle schema
- `bun drizzle:migrate` - Run Drizzle migrations against Postgres
- `bun drizzle:studio` - Open Drizzle Studio GUI (web app only)

### Testing

- `bun run test` - Run all tests (Turbo runs unit + E2E across workspaces). Use `bun run test`, not bare `bun test`: `test` is a Bun builtin, so `bun test` launches Bun's own runner instead of the Turbo script and mass-fails on Vitest-only APIs like `vi.hoisted`. Only the bare word is shadowed — `bun test:e2e` and the other `test:*` scripts resolve normally.
- `bun test:e2e` - Run Playwright E2E tests (via `packages/e2e` workspace)
- `bun test:headed` - Run E2E tests in headed mode (visible browser)
- `bun test:debug` - Run E2E tests in debug mode
- `bun test:report` - Show Playwright test report
- `bun --filter web test` - Run Vitest unit tests (web app only)
- `bun --filter web test:watch` - Run Vitest unit tests in watch mode
- `bun --filter web test:coverage` - Run unit tests with coverage report
- `bun --filter e2e test:e2e tests/navigation.spec.ts` - Run a single E2E test file
- `bun --filter e2e test:e2e -g "test name"` - Run E2E tests matching a name pattern
- `bun --filter web test src/lib/__tests__/utils.test.ts` - Run a specific unit test file

### Build and Lint

- `bun build` - Build all workspaces for production (via Turbo)
- `bun preview` - Preview production build (web app)
- `bun --filter desktop tauri build` - Build desktop binaries for current platform
- `bun lint` - Run ESLint across all workspaces (via Turbo)
- `bun lint:fix` - Fix ESLint issues automatically

## Architecture Overview

Aquila is a **monorepo** using Turbo and Bun workspaces containing:

### Workspaces

- **`apps/web`**: Astro web application with SSR, deployed to Vercel
- **`apps/desktop`**: Desktop application (Tauri v2 + SvelteKit, SPA mode)
- **`packages/game`**: Phaser 3 game engine logic (`@aquila/game`)
- **`packages/stories`**: Story content and character system (`@aquila/stories`) — raw markdown compiled to generated dialogue/flow
- **`packages/assets`**: Shared game assets

### Technology Layers

- **Web UI Layer**: Astro SSR with Svelte components for interactivity
- **Game Engine Layer**: Phaser 3 (separated into `@aquila/game` package)
- **Story System**: Compile-from-raw architecture in `@aquila/stories` package (markdown acts → generated dialogue/flow)
- **Database Layer**: Drizzle ORM targeting PostgreSQL-compatible databases
- **Deployment**: Vercel serverless (web) with SSR support; generated media (images, audio) is served from the Cloudflare R2 CDN, not the Vercel bundle (see Generated Asset Delivery)

## Key Patterns

### Database Development

- **Schema Changes**: Update `apps/web/src/lib/drizzle/schema.ts`, then run `bun drizzle:generate`
- **Repository Pattern**: Use repository class methods from `drizzle/repositories.ts`, not direct SQL
- **Environment Variables**: Ensure `DATABASE_URL` is set for local dev, CI, and production
- **Optional Tuning**: `DB_ALLOW_SELF_SIGNED=true` for non-production self-signed certs, `DB_POOL_MAX` for connection pool size (defaults to 10)
- **Authentication**: Better Auth uses PostgreSQL via Drizzle, configured in `apps/web/src/lib/auth.ts`
- **Auth build guard**: better-auth needs zod v4, so every workspace pins `zod` ^4 and shares one root copy (Astro keeps its own nested zod v3, which the app never touches). A function that shipped with the wrong zod once broke every sign-in with `sessionSchema.loose is not a function`; `apps/web/scripts/assert-auth-bundle.ts` fails the build if better-auth cannot load from the built function

### Game Development

- **Package Structure**:
  - Game engine and character runtime live in `packages/game/src/` as `@aquila/game` workspace package
  - Story content lives in `packages/stories/` as `@aquila/stories` workspace package (raw markdown → compiled output)
  - Web app imports both: `import { BaseScene, getStoryContent } from '@aquila/game'` and `import { getTranslations, getStoryFlow } from '@aquila/stories'` (`@aquila/game` re-exports `getStoryContent` from `@aquila/stories`)
- **Scene Architecture**:
  - All scenes extend `BaseScene` (from `@aquila/game`)
  - `StoryScene` extends `BaseScene` and adds checkpoint/save functionality, choice system, progress map
  - Scenes use section-based navigation via `SceneDirectory` and `sectionKey`
  - Dialogue UI automatically created with Enter/Backspace navigation
- **Character System**:
  - Character runtime lives in `packages/game/src/characters/` (`CharacterDirectory`, `Character`, `instances`) as part of `@aquila/game`
  - Per-story character definitions are generated by the stories compiler into `packages/stories/src/generated/[story]/characters.ts`
  - `CharacterDirectory` provides lookup by ID and name (supports both real names and legacy aliases)
  - Player name substitution built into `BaseScene.showDialogue()`
- **Story Content (compile-from-raw)**:
  - Author stories as raw markdown acts under `packages/stories/raw/[storyName]/` (e.g., `act1.md`, with branches/chapters as subdirs) plus a per-story `compiler.config.ts`
  - **Background prompts** live in YAML, not in the acts: one file per act at `raw/[story]/docs/backgrounds/<act path>.yaml` mapping each background id to its `prompt`. The act's ` ```bg ` block holds only the id (write an id again to show that image again). An id is the image's file name and its R2 key, so never rename one once its PNG exists. A cue with an unknown id fails the compile; an entry no cue uses is a warning
  - Compile with `bun compile:stories` (runs `packages/stories/src/compiler/cli.ts`) — emits `packages/stories/src/generated/[story]/` (dialogue, flow, characters, portraits, backgrounds, image-assets) and loaders under `packages/stories/src/stories/[story]/`
  - `packages/stories/src/generated/` is gitignored, never committed: the raw markdown is the only source. The root `postinstall` compiles it on every `bun install`, and web `dev`/`build`, `voice:*` and the R2 publisher (`assets`) recompile first. After editing raw markdown mid-session, rerun `bun compile:stories` (or restart `bun dev`); in a fresh checkout run `bun install` before reading generated files
  - Core types: `DialogueMap`, `ChoiceMap` in `packages/stories/src/types.ts`; `FlowConfig` in `packages/stories/src/flow-types.ts`
  - Multi-language: `dialogue.zh.ts` and `choices.todo.zh.ts` generated per story; UI strings live in `packages/stories/src/translations/` (`en.json`, `zh.json`)
  - **Translations**: English and Japanese story text are mirror trees `raw/[story]/en/` and `raw/[story]/ja/`, aligned entry for entry with the zh source and compiled to `dialogue.en.ts` / `dialogue.ja.ts`; a tree may be partial (untranslated scenes read the zh text). Names and terms come from the story's `docs/translation-glossary.md` when it has one — see the `translating-stories` skill
  - Access via `getStoryContent(storyId, locale)` and `getStoryFlow(storyId)` from `@aquila/stories`
  - **Voice**: a Japanese dub (ElevenLabs `eleven_v4`) that plays for every reading language; cast in `raw/[story]/docs/voice-cast.json`, Japanese lines from the ja reader text or `docs/voice-script.ja.json`, generated with `bun --filter @aquila/stories voice:generate`, DVC-tracked under `packages/assets/voice/<story>/` and synced to R2 (see Authoring Sources and Generated Asset Delivery) — see the `voice-casting` skill
  - **Background art**: backgrounds that include the cast (prompts in `docs/backgrounds/`) follow a per-story `raw/[story]/docs/art-bible.md` (set, seating plan, outfits, camera angles, shot list) and the reference images in `backgrounds/_reference/` (empty sets, plus one full-body `outfit_<id>.png` per character for any shot that shows legs or feet); generated with Codex, reviewed zoomed in and side by side, and tracked in DVC — see the `arranging-story-backgrounds` skill
- **Story Flow**:
  - `SceneFlow` (in `@aquila/game`) manages graph-based scene transitions using `FlowConfig` (type imported from `@aquila/stories`, instances generated by the compiler)
  - Stories register scenes and choices as graph nodes; `SceneFlow.advance()` / `SceneFlow.resolveChoice()` navigate the graph
  - Add new stories by authoring raw markdown + `compiler.config.ts` under `packages/stories/raw/[story]/`, running `bun compile:stories`, and registering the loader in `packages/stories/src/stories/index.ts` (see the `orchestrating-stories` skill for the full workflow)
  - The `StoryId` enum in `apps/web/src/lib/story-types.ts` is the canonical list of valid story identifiers (`train_adventure`, `dont_save_me_before_midnight`)
- **Integration**: Astro pages initialize Phaser scenes with `game.scene.start()` and pass data via registry

### Authoring Sources (DVC)

- **What lives where**: authoring payloads — backgrounds, portraits, covers, SFX/BGM, voice takes and `index.json` under `packages/assets/media/` and `packages/assets/voice/` — are DVC directory targets on the Google Drive remote. Git carries only `.dvc` pointers (`backgrounds.dvc`, `characters.dvc`, split `backgrounds/**/*.dvc`/`characters/**/*.dvc`/`sfx/**/*.dvc`/`bgm/**/*.dvc`, `covers.dvc`, `voice/<story>.dvc`), never payload bytes. The only Git-owned payloads are the four Seventh Mirror fixture PNGs negated in `.gitignore`
- **No Git binary staging**: never `git add -f` a payload. After editing, run `dvc add <directory>`, then `git add` the pointer and any nested `.gitignore`; `git add .` cannot stage payloads because `.gitignore` matches them by extension
- **Targeted hydration**: pull only the directory you read, e.g. `dvc pull packages/assets/voice/train_adventure.dvc`. A pointer with no checked-out directory fails source consumers with the exact `dvc pull` command instead of treating the files as absent. `dvc status` is the completeness check; the guard is only a missing-output check
- **Shared cache**: agents and worktrees on one machine share one absolute cache outside the worktree (`dvc cache dir --local ~/.cache/dvc/aquila`, confirmed per worktree). Keep the default `reflink,copy`; do not configure symlink or hardlink mode (the publisher's realpath checks depend on real files). Never run `dvc gc -w` against a shared cache
- **Push contract**: `dvc push` every asset revision before publishing the Git commit that moves its pointer, and push from the checkout whose HEAD is the tip. `.husky/pre-push` enforces one pointer revision per push: an intermediate pointer that differs from the tip, a non-HEAD ref, a dirty pointer, a missing DVC install or a failed/unverified upload fails the push. Recovery is to squash the pointer changes into one revision, or push each revision separately from its matching checkout — never `git push --no-verify`. Commits the destination remote already has (a rebase or merge of `main`) are skipped, so a code-only push needs no DVC; for a never-fetched destination the hook uses every fetched remote as evidence. A reverted or cherry-picked revision the DVC remote already has does not need to be in the local cache. Hosted agents and bots that bypass local hooks must follow the same contract
- **Write auth is the developer's OAuth sign-in**: CI reads with the Viewer service account (the `GDRIVE_CREDENTIALS_DATA` GitHub secret). Writes use the developer's Google sign-in: locally, the OAuth client id and secret live in `.dvc/config.local` (never committed) and the token in PyDrive2's cache; in hosted Claude sessions the environment's `GDRIVE_CREDENTIALS_DATA` holds that user token (DVC reads this variable for both login types), so set no service-account options there — `dvc cache dir --local` is the only per-checkout setup, and pull, push and the pre-push hook all use the token. A service account cannot write here (a personal Drive gives it no storage quota). Keep the OAuth app "In production": a token issued while it is in Testing expires after 7 days. Without write auth, stop rather than publish a pointer whose data is not uploaded
- **Source-free CI**: PR build, lint and unit jobs, and the E2E job on `main`, need no DVC payloads and no Drive credentials. `verify-visual-fixtures` reads only the four retained fixture PNGs; `production-visual-allowlist.test.ts` recognizes either hydrated directories or `.dvc` pointers. Real voice-index validation (`voice:check`) runs in the hydrated `Media Sync` workflow and locally after a pull; a `main` push that changes only non-ending story sources or voice-support code pulls the voice targets, runs `voice:check` and uploads nothing, while ending notes, catalog bindings and compiler code take the full media path because the compiled ending list validates avatar names. A non-draft same-repo PR follows the same mode without R2 credentials: on media changes it compares the base and PR voice DVC directory manifests, rejects a changed hash at an existing `.mp3` path, and reads the public production object at the published key of each take absent from the base so a pruned take cannot return with different bytes, then runs `media:sync --validate-only` to check every hydrated source locally, so PR-controlled compiler and catalog code never runs with the release credential; a fork or draft PR still needs a trusted-branch dry run before merge
- **Dispatch modes**: `Media Sync` takes `dry_run` (HeadObject comparison, no PutObject; the report names every key it would create or update, so an empty list plus zero conflicts is a proven no-op). It defaults to true, and a manually dispatched production upload is refused outside `main`; publish by hand only from `main` with `dry_run` explicitly false. `Visual Release` takes `action: plan` (reports the release plan, never publishes, activates, rolls back or verifies the CDN). Both read the Drive remote with the Viewer service account (`GDRIVE_CREDENTIALS_DATA`) and pull only their selected pointers; `rollback` reads only R2. Manual dispatches run the selected ref's code with the R2 release credentials, so dispatch only trusted branches. A forced push never publishes by itself

### Generated Asset Delivery (R2 CDN, not Vercel)

- **Rule**: every generated asset (images: backgrounds, portraits, covers; audio: voice, BGM, SFX) is published to the Cloudflare R2 delivery bucket and served from `assets.aquila.cwchanap.dev`. Never commit generated binaries under `apps/web/public/` or otherwise let them into the Vercel build output — the Vercel bundle holds the app, not the media
- **Visual releases and BGM/SFX**: use the publisher CLI (`bun --filter @aquila/infra-cloudflare assets ...`; see `docs/infrastructure/visual-asset-publisher.md` and `docs/infrastructure/r2-visual-asset-delivery.md`). Objects are content-addressed under `vn/objects/` and a release becomes live when its pointer is activated. Build asset paths with the helpers in `packages/stories/src/runtime-assets/paths.ts`, never by hand
- **Backgrounds, portraits and sounds publish on merge**: the `Visual Release` workflow publishes and activates a story's release on every push to `main` that touches its `backgrounds.dvc`/`characters.dvc` (or split `backgrounds/**/*.dvc`/`characters/**/*.dvc`) pointers (15 to 25 minutes for `train_adventure`), and a separate audio release when `sfx.dvc`/`bgm.dvc` or a split `sfx/**/*.dvc`/`bgm/**/*.dvc` pointer changes (a couple of minutes, ffmpeg on the runner). It pulls only that story's publishable pointers and requires a clean scoped `dvc status` first; reference art is never pulled. A merged PR goes live by itself. Run it by hand (Actions, Run workflow, pick `visual` or `audio`; `action: publish`) to go live before a merge, since Vercel previews read the production release, with `action: plan` to inspect the release without writing, or with `rollback` and a release id to undo one; each run's summary names the release that was live before. The Seventh Mirror is not part of it
- **Story sounds (SFX and BGM)**: cues are fenced `sfx`/`bgm` blocks in the raw acts, with one row per key in `raw/[story]/docs/audio-plan.json`. The chosen sounds are DVC-tracked at `packages/assets/media/<story>/sfx/<key>.mp3` and `bgm/<key>.mp3` (pull the story's pointer before generating; `dvc add` + `dvc push` after). Make them with the ElevenLabs connector (SFX) or `bun --filter @aquila/stories audio:generate --story <rawFolder> --missing --max-requests <n>` (needs `ELEVENLABS_API_KEY`, which is how BGM is made: the connector has no music model). The encoder levels every sound (SFX −24 LUFS, BGM −30 LUFS, a −3 dB peak limiter on top). A cue with no file yet only warns and plays silence. Sound plays only in Visual mode, and the reader reads the production audio release for the Platform and the shorts in every environment, previews included
- **Covers and voice**: the authoring sources are DVC-tracked at `packages/assets/media/<story>/covers/cover.png`, `packages/assets/media/<story>/endings/<id>.png` and `packages/assets/voice/<story>/` (line mp3s + `index.json`). `bun --filter @aquila/infra-cloudflare media:sync` reads them from the hydrated working copy and uploads to `vn/covers/<story>.webp`, `vn/endings/<story>/<id>.webp` and `vn/voice/<story>/`; the `Media Sync` workflow runs it on every push to `main` that touches a `covers.dvc`, `endings.dvc` or voice pointer, ending notes, catalog bindings or compiler code, after pulling every tracked voice, cover and ending target and running the real `voice:check`, so a merged PR publishes itself. A push that changes only other story/voice inputs runs the check without covers or any upload. `index.json` is versioned with its takes in the same DVC directory; there is no separate index directory or Git copy
- **Reader config**: the web app reads `PUBLIC_ASSET_BASE_URL` and `PUBLIC_ASSET_ENVIRONMENT` (set together on Vercel). Stories in `PRODUCTION_VISUAL_STORY_IDS` (the five short stories and `train_adventure`) always read the production release, previews included, and must be published to production (the `Visual Release` workflow does it when their art merges) before the allowlist change ships; The Seventh Mirror follows the per-environment preview pointers. Do not add same-origin `/assets/...` URLs for generated media
- **Local dev**: with those variables unset, short-story art, covers, voice and sound are simply absent. To see them, set `PUBLIC_ASSET_BASE_URL=https://assets.aquila.cwchanap.dev/` and `PUBLIC_ASSET_ENVIRONMENT=production` in `apps/web/.env` (read-only against production)
- **Sources**: authoring originals (source PNGs, raw audio) stay out of the Vercel bundle too — they live in DVC under `packages/assets/` (plus the private `aquila-vn-source` archive), never in `public/` and never in Git bytes
- **Only exception**: the tiny local-dev/e2e fixtures in `apps/web/public/assets/vn/` (`objects`, `audio`, `previews/hpa-228-local`, about 0.3 MB). Do not add to them

### Component Architecture

- **Astro Components** (`.astro`): Minimal server-rendered templates - extract logic to TypeScript modules
- **TypeScript Logic Modules**: Complex behavior lives in `apps/web/src/lib/` as manager/controller classes
- **Svelte Components** (`.svelte`): Interactive UI elements requiring `client:load` directive in Astro
- **Button Variants**: Use `Button.svelte` with `variant="menu"` for glassmorphism game UI
- **Path Aliases**: `@/` maps to `apps/web/src/` within web app workspace
- **Manager Pattern**: Create manager classes (e.g., `ReaderManager`) in `apps/web/src/lib/` to handle business logic, state management, and DOM manipulation separately from Astro pages

### Astro Page Best Practices

- **Keep pages minimal**: Astro files should be templates with minimal `<script>` logic
- **Extract TypeScript**: Move all business logic, state management, and DOM manipulation to separate `.ts` files
- **Initialization only**: `<script>` tags should only import managers and call initialization methods
- **Example structure**:

  ```astro
  ---
  // Frontmatter: imports and server-side data
  const locale = 'en';
  ---
  <MainLayout>
    <div id="container"></div>

    <script define:vars={{ locale }}>
      import { Manager } from '@/lib/manager';
      document.addEventListener('DOMContentLoaded', () => {
        new Manager(locale).initialize();
      });
    </script>
  </MainLayout>
  ```

### Translation & Internationalization (i18n)

- **Routing**: All pages live under `apps/web/src/pages/[locale]/` (supports `en` and `zh`). Middleware in `middleware.ts` redirects bare paths to `/en/`. `/zh/` routes are auto-generated proxy pages by `scripts/generate-zh-proxy-pages.ts`, which runs automatically before `dev` and `build` — do not edit files in `pages/zh/` directly.
- **Central location**: All user-facing text lives in `packages/stories/src/translations/` (JSON files)
- **Access pattern**: Import and use `getTranslations(locale)` from `@aquila/stories`
- **No hardcoded text**: Never put UI strings directly in components - always reference translation keys
- **Consistency**: Add new keys to both `en.json` and `zh.json` simultaneously

### DOM Manipulation Safety

- **Never use `innerHTML`**: Security risk and bypasses sanitization
- **Safe methods**: Use `document.createElement()`, `textContent`, `appendChild()`, `removeChild()`
- **Helper functions**: Create reusable DOM builders like `createCard()`, `createButton()`
- **Type safety**: Properly type DOM elements and event handlers

### API Development

- **Route Pattern**: Files in `apps/web/src/pages/api/*.ts` export HTTP method functions (`GET`, `POST`, etc.)
- **Type Safety**: Use `APIRoute` type from Astro for route handlers
- **Authentication**: Better Auth integration via `/api/auth/[...all]` catch-all route
- **Repository Calls**: API routes delegate to repository class methods
- **Error Handling**: Return consistent JSON responses with appropriate status codes
- **Input Validation**: Use Zod schemas from `lib/schemas.ts` at API boundaries; shared validation helpers in `lib/validation.ts`

### Styling System

- **Tailwind v4**: Uses inline `@theme` configuration in `apps/web/src/styles/global.css`
- **Design Tokens**: CSS custom properties for theming (light/dark variants)
- **Utility Function**: `cn()` in `apps/web/src/lib/utils.ts` combines `clsx` + `tailwind-merge`
- **Visual Style**: Glassmorphism UI patterns (`bg-white/10 backdrop-blur-sm`)

### Game-Web Integration

- **URL parameters**: Pass character names and story selections via query strings
- **Scene data**: Initialize Phaser scenes with `game.scene.start('SceneName', { data })`
- **Navigation flow**: Web setup → character creation → Phaser game initialization
- **Asset management**: Game assets loaded through Phaser, UI assets through Astro/Vite

## Testing Guidelines

- **Unit Tests (Vitest)**:
  - Located in `apps/web/src/**/__tests__/*.test.ts`
  - Run with `bun --filter web test`
  - Use `jsdom` environment for browser API mocking
- **E2E Tests (Playwright)**:
  - Located in `packages/e2e/tests/`
  - Executed via `packages/e2e` workspace (see `packages/e2e/playwright.config.ts`)
  - Port consistency: Dev server must run on port 5090
  - Viewport testing: Desktop + mobile (Pixel 5, iPhone 12)
  - Page objects: Use `MainMenuPage`, `StoriesPage` from `tests/utils.ts`
  - Categories: Homepage UI, Stories navigation, responsive design, accessibility

## Key File Locations

### Workspace Packages

- **`packages/game/src/`**: Phaser scenes (`BaseScene`, `StoryScene`, `PreloadScene`), `SceneDirectory`, `SceneFlow`, `CheckpointStorage`, `StoryProgressionMap`/`ProgressMapModal`, and the character runtime (`characters/CharacterDirectory.ts`, `Character.ts`, `instances.ts`)
- **`packages/stories/`**:
  - `raw/[story]/` - Hand-authored markdown acts + per-story `compiler.config.ts` (source of truth)
  - `src/compiler/` - The compiler (`cli.ts`, `compile.ts`, `parse-scene.ts`, `parse-characters.ts`, `build-graph.ts`, `emit.ts`, `validate.ts`)
  - `src/generated/[story]/` - Compiled output (dialogue, flow, characters, portraits, backgrounds) — gitignored, built by `bun install` / `bun compile:stories`; never edit
  - `src/stories/` - Generated loaders + `index.ts` story registry
  - `src/translations/` - UI text translations (`en.json`, `zh.json`)
  - `src/types.ts` - Core types (`DialogueMap`, `ChoiceMap`, `DialogueEntry`)
  - `src/flow-types.ts` - Flow graph types (`FlowConfig`, `FlowNodeDefinition`)
- **`packages/assets/`**: Shared game assets (images, audio)

### Web App (`apps/web/src/`)

- **Database**: `lib/drizzle/` (schema, repositories, migrations)
- **UI Components**: `components/` (Astro) + `components/ui/` (Svelte)
- **Pages**: `pages/` (routes) + `pages/api/` (API endpoints)
- **Styles**: `styles/global.css` (Tailwind v4 config + CSS variables)
- **Authentication**: `lib/auth.ts` (Better Auth config)
- **Business Logic**: `lib/` (manager classes, utilities)

## Environment Requirements

- **Package Manager**: Bun 1.1.26+ (enforced via `packageManager` field in `package.json`)
- **Monorepo Tool**: Turbo for parallel task execution and caching
- **Node/Runtime Version**: Bun v1.1.26+ (includes TypeScript 5.9+)
- **Database**: Prisma Postgres (managed PostgreSQL)
- **Required Environment Variables**: `DATABASE_URL` for PostgreSQL connection
- **Required in Production**: `BETTER_AUTH_SECRET` for auth session encryption; `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` for Google sign-in (see `docs/auth-google-setup.md`)
- **Optional Environment Variables**: `DB_ALLOW_SELF_SIGNED`, `DB_POOL_MAX`, `BETTER_AUTH_URL`, `TRUSTED_ORIGINS`, `PUBLIC_AUTH_URL`
- **Migration Tools**: `drizzle-kit` for migrations, Bun's native TypeScript execution for scripts
- **Development Tools**: ESLint with Astro + Svelte plugins, Prettier with lint-staged (Husky hooks)
