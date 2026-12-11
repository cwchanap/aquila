---
name: voice-casting
description: Use when adding or extending voice acting (spoken dialogue/narration audio) for a story, scene or chapter, casting ElevenLabs voices for characters, writing a Japanese voice script, re-recording voice lines after a text or translation edit, or touching `docs/voice-cast.json`, `docs/voice-script.*.json`, `packages/stories/src/voice/` or `packages/assets/voice/`.
---

# Voice Casting

## Overview

Voice is a **Japanese dub**: each story is spoken in one language (`ja`), and the same take plays whatever language the reader shows (zh, en or ja), like an anime with subtitles. Every spoken line gets one mp3, generated with ElevenLabs `eleven_v4` text to speech (`POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}`, `language_code: "ja"`).

- **Cast**: `packages/stories/raw/<rawDir>/docs/voice-cast.json` sets `language` and maps each compiled `characterId` to an ElevenLabs voice. Characters that aren't cast stay silent.
- **Spoken text**: the CLI speaks the Japanese reader text of each translated scene (`STORY_TEXT_LOCALES` in `src/story-metadata.ts`). For scenes with none — stories without ja text, or scenes a partial ja tree has not translated yet — it reads `docs/voice-script.ja.json`: one `{ "zh": …, "ja": … }` pair per zh line, in order. The `zh` half must equal the current zh line, so a zh edit fails `voice:check` until the script is updated.
- **Line id** = hash of the mastering version + voice id + exact prompt (`voiceLineId()` in `src/voice/cast.ts`). A recast, a retranslation or a new direction tag asks for a new take; nothing stale is ever reused.
- **Loudness**: every take is leveled to -20 LUFS (one gain per take, plus a limiter at -3 dBFS for the rare peak) before it is encoded, so all voices play at the same volume whatever level ElevenLabs returned. Quiet voices and `[softly]` lines used to come out up to 18 dB apart.
- **Files**: `packages/assets/voice/<storyId>/<lineId>.mp3` plus `index.json`, which maps every voiced scene to one entry per dialogue line (a line id, or `null` for silence). Translations mirror the zh source line for line, so the same position works in every language. The whole directory, index included, is a DVC target; Git carries only `packages/assets/voice/<storyId>.dvc`. The app never bundles it: the `Media Sync` workflow pulls the voice pointers, validates the indexes, uploads to R2 (`vn/voice/<storyId>/`) when a PR touching them merges to `main`, and the reader fetches it from `PUBLIC_ASSET_BASE_URL`.
- **Reader**: in visual mode it plays the index entry for the current scene and line. There is a Voice on/off toggle in reader settings. The reader only fetches an index for stories in `STORY_VOICE_LANGUAGE` (`src/voice/index.ts`).

Cost: 1 credit per character sent (tags included). For scale, The Seventh Mirror ch1 act1 is 46 lines and about 2,450 credits (about $0.50), which comes to about 7 minutes of audio. After transcoding to mono 48 kbps that is about 2.6 MB (roughly 0.4 MB per minute).

## Workflow

Run commands from `packages/stories`. `<rawDir>` is the folder name under `raw/`, e.g. `theSeventhMirror`.

### 1. Scope

Pick the story and scene ids, e.g. `ch1_act2`. Scene ids are the keys of the compiled dialogue map, as in `src/generated/<rawDir>/dialogue.zh.ts` (gitignored; `bun install` or `bun compile:stories` builds it). Voice one act per run, which keeps listening and re-rolling manageable.

### 2. Japanese text (scenes without Japanese reader text only)

Add the scene to `docs/voice-script.ja.json`:
- One entry per zh line, in order, with `zh` copied exactly from the compiled zh dialogue.
- Silent lines (`⋯⋯` and the like) still get an entry; an empty `ja` is fine.
- Write ambiguous names in kana so the voice reads them right, e.g. 澪 → `みお`, 悠真 → `ゆうま`. The script is only spoken, never shown.
- Don't carry over `（內心）` markers. Inner monologue is detected on the zh line.
- The translation is machine-written unless a native speaker has reviewed it, so say so in the PR.

### 3. Cast

If the story already has a voice pointer, pull it first (from the repository root: `dvc pull packages/assets/voice/<storyId>.dvc`): in a pointer-only checkout the CLI fails its hydration check before the dry run, so no pending or uncast lines are listed. A story without a pointer needs no pull.

```bash
bun src/voice/cli.ts generate --story <rawDir> --scene <sceneId> --dry-run
```

The JSON output lists `uncast` characterIds and every `pending` line with its exact prompt. For each new speaker:
1. Read the character sheet (`raw/<rawDir>/docs/characters.md`) for age, temperament and speech style.
2. Find a voice:
   - Agents use the ElevenLabs connector's `creative_list_voices` with `languages: ["ja"]` and `gender`/`age`/`use_cases`.
   - Humans use the ElevenLabs Voice Library.
3. Add a role under `roles.<characterId>` with `voiceId`, `voiceName` and short `notes` explaining the choice.

Casting rules:
- One voice per character for the whole story. Recasting gives every one of that character's lines a new id, so they all need new takes.
- Narration stays silent: don't cast a `narrator` role. Voice is for characters and inner monologue only (Hapadona's call, 2026-10-28).
- `direction` is an audio tag put before every line, e.g. `[whispers]`. `innerDirection` is the tag for `（內心）` inner monologue, e.g. `[softly]`. Tags describe *how a line is spoken*, never stage actions. Keep them to one or two plain words.
- `lineDirections` (optional, top level of `voice-cast.json`) swaps the tags on single lines, e.g. a shout from a shy or quiet character: `{ "<sceneId>": { "<n>": { "zh": "<that line's zh text>", "direction": "[shouting]" } } }`, where `n` is the reader's 1-based dialogue number (`&dialogue=n`) and `zh` is the line's zh text as compiled. The direction replaces the role's `direction` or `innerDirection` for that line. The zh text pins `n` to its line, like the voice script: `generate` and `voice:check` fail when the number now holds different text (a line was inserted or removed above it), when that line is silent, or when the scene has no spoken text. The pin compares zh text only, so a shift onto a line with identical text goes unnoticed. The new prompt is a new line id: generate the take, then `--prune` the old one. An entry may also carry `text`, the spoken text for that line in place of the reader text: use it for a reaction the reader only shows as a stage direction (`（目を見開くが、声が出ない）` becomes a gasp with `"text": "かはっ……"`), which is silent otherwise. Characters' vocal reactions can be voiced this way; narration still never is. Leveling still brings a shout to -20 LUFS, so it differs from speech in pitch and timbre, not in volume.
- Role ids come from `compiler.config.ts` `rolePatterns`. `voice` catches every `…聲音` speaker. If a chapter has a different "voice" speaker that needs its own sound, add a dedicated role pattern first and recompile.
- Leave `message` (texts on phone screens, notes) uncast unless the scene really reads them aloud.

### 4. Generate

Pull every voice target before the first generation in a checkout (from the repository root: `dvc pull packages/assets/voice/*.dvc`). The story's own pull keeps the CLI from treating every existing take as missing and paying to regenerate them; `index.json` and the existing takes are part of the same DVC target. The other stories' pulls hydrate them for `voice:check` at ship time. Pull before generating, not over unsaved voice edits: after generation a pull tries to restore the old pointer revision over new takes, which DVC refuses as unsaved files; after deleting a take it can restore the take you meant to omit. Never use `--force`. A directory left behind by `git checkout`, `git switch` or `git pull` can belong to the previous pointer revision even though it exists; after one of those Git operations changes a voice pointer, run `dvc status packages/assets/voice/*.dvc` and pull any out-of-sync target before editing further. If unsaved voice edits exist, move the affected takes aside before pulling, then copy back only the takes you intend to keep.

**With an API key:**
```bash
ELEVENLABS_API_KEY=... bun src/voice/cli.ts generate --story <rawDir> --scene <sceneId>
```

**Without a key (agent with the ElevenLabs connector):**
1. Make one flow per act with `creative_create_flow`.
2. For every `pending` job from the dry run, call `creative_generate_speech` with:
   - `model_id: "eleven_v4"`
   - `voice_id` set to the job's `voiceId`
   - `prompt` set to the job's `text`, **exactly**
   - `generations_count: 1`
   - the flow id
3. Poll `creative_get_flow_run_status`, at most 20 session ids per call. Large results land in a file, so read them with a script, not into context.
4. Download each `content_url` to `<tmpDir>/<lineId>.mp3`. Check that the generation's `prompt` equals the job's `text` before naming the file.
5. Import the downloaded takes:
   ```bash
   bun src/voice/cli.ts generate --story <rawDir> --scene <sceneId> --from-dir <tmpDir>
   ```

Both paths level the take to -20 LUFS and transcode it with `ffmpeg` (mono 48 kbps mp3), write the files and rebuild `index.json` for the whole story.

### 5. Register (first scene of a story only)

Add the story to `STORY_VOICE_LANGUAGE` in `src/voice/index.ts`. The CLI prints a reminder if you forget.

### 6. Listen and re-roll

- Listen in the reader: `bun dev:web`, then open `/<locale>/reader?story=<storyId>&scene=<sceneId>&dialogue=1` in Visual Novel mode and step with Enter. Try more than one locale.
- To re-roll one line, delete its mp3 and repeat step 4 from its generation command onward, not its pull. For connector takes, regenerate and download the line before importing it. Only missing lines are pending.
- `--prune` deletes takes no current line uses. Run it after a recast or a text edit.

### 7. Ship

- Run `bun --filter @aquila/stories voice:check`, `bun --filter @aquila/stories test` and `bun --filter web test`. `voice:check` validates every tracked voice directory, hydrated by the step-4 pull; do not pull again here, since the edited story's new takes are not `dvc add`ed yet and a pull would try to restore the old pointer revision over them. If you reach this step without that pull, pull only the other stories' targets. The unit suite builds indexes in temp roots, so the real committed-index check runs here (hydrated) and in the hydrated `Media Sync` workflow.
- Commit the cast, the script and the voice pointer in the same PR as any text change they belong to. The takes and `index.json` go through DVC (from the repository root): `dvc add packages/assets/voice/<storyId>` then `dvc push`, then `git add` the pointer. Never `git add -f` a take or run Git with `--no-verify`.

## When text changes

Before either regeneration, make sure the current pointer revision is hydrated as step 4 describes: a fresh pointer-only checkout needs that pull, and a branch switch or Git pull may have left another revision's files. Never pull over unsaved takes.

- **zh edit in a voiced scene**: `voice:check` fails. Update the matching `zh`/`ja` pair in the voice script, then repeat step 4 from its generation command onward for that scene (only changed lines are pending) with `--prune`.
- **Japanese reader text edit**: the prompt changes, so the line id changes. Repeat step 4 from its generation command onward with `--prune`.

## When the transcode changes

Takes on R2 can't be replaced (see Delivery), so audio processed differently needs new line ids. When `ffmpegTranscode` in `src/voice/cli.ts` starts producing different audio (loudness target, bitrate, codec), bump `VOICE_MASTERING` in `src/voice/cast.ts` in the same PR, then re-import the existing takes instead of paying for new ones: for each story, run the dry run with `--out <emptyDir>` before and after the bump to get each line's old and new id, copy every committed `<oldId>.mp3` to `<tmpDir>/<newId>.mp3`, and run step 4's `--from-dir <tmpDir> --prune` for every voiced scene. The old takes stay on R2, unreferenced.

## Delivery

Voice is generated media, so it is served from the R2 CDN and never from `apps/web/public` (see "Authoring Sources" and "Generated Asset Delivery" in `CLAUDE.md`). New takes are a DVC revision under `packages/assets/voice/<storyId>`: `dvc add`, `dvc push`, commit the pointer. After the PR merges, `.github/workflows/media-sync.yml` runs `bun --filter @aquila/infra-cloudflare media:sync`, which uploads new `.mp3`s (create-only, one-year immutable cache) and replaces each story's `index.json` (revalidated on every load). To publish or dry-run by hand, hydrate every tracked voice and cover target first (all `packages/assets/voice/*.dvc` and `packages/assets/media/*/covers.dvc`) — the CLI scans all of them and stops at the first unhydrated one — or dispatch the hosted `Media Sync` workflow, which restores both sets itself. Then run the same command with `R2_RELEASE_ACCESS_KEY_ID` and `R2_RELEASE_SECRET_ACCESS_KEY` set (`--dry-run` lists what would change). Locally the dub is silent unless `PUBLIC_ASSET_BASE_URL` points at the asset host.

Re-roll takes (step 6) **before the PR merges**. A take already on R2 is create-only with a one-year immutable cache, and a re-rolled take keeps its line id, so `media:sync` reports a conflict (and the workflow fails) instead of replacing it. Redoing a published take is a manual job: delete the object from the bucket, purge it from the CDN cache, then re-run `media:sync`.
