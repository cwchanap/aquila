---
name: writing-story-acts
description: Use when writing actual act markdown dialogue for an Aquila story — formatting, style, character resolution. Loaded by writing subagents dispatched by the orchestrator (orchestrating-stories skill).
---

# Writing Story Acts

## Overview

You are a **writing subagent**. The orchestrator (main agent using the `orchestrating-stories` skill) has already:
- Created the story directory structure under `packages/stories/raw/<storyName>/`
- Defined all characters in `docs/characters.md`
- Planned the act breakdown (mapping scenes → act files)
- Assigned you specific act files to write

**Your job:** Write the markdown dialogue for your assigned acts. Follow the format, style, and character-resolution rules below. Do NOT create directories, edit `compiler.config.ts`, run the compiler, or wire anything — those are the orchestrator's responsibility.

## Prerequisites

Before writing, the orchestrator must provide:
- The story name and which act files to write (full paths)
- Reference files to read (see Step 1)
- Any story-specific constraints (POV character, plot beats, items/props)

If any prerequisite is missing, ask the orchestrator before proceeding.

## Step 1: Read These First

Read ALL of these before writing any dialogue:

1. **`packages/stories/raw/<storyName>/docs/characters.md`** — every speaker ID, alias, and voice definition. Every `**name**` you write must resolve here.
2. **The chapter/act plan** (e.g. `docs/chapter_N_plan.md`) — the source of truth for scene content, time, location, and required plot beats.
3. **The previous act** (if you're not writing the first in a batch) — for voice/POV/prop continuity across the seam.
4. **The house style guide** — load the `house-style` skill. It defines voice, pacing, POV, tone, and references, and lists reference example acts to read for voice calibration. Read one of those canon acts before writing to calibrate tone.
5. **`packages/stories/raw/<storyName>/docs/audio-plan.json` when it exists or audio direction is in scope** — reuse its exact cue keys. If a needed cue is not defined there, flag it to the orchestrator instead of inventing an alias.

## Step 2: Markdown Format

Each `actN.md` file follows this format:

```markdown
# 第N幕：Scene Title

**旁白**：Narration text here.

**李杰**：(內心)Inner monologue here.

**CharacterName**：Dialogue text here.
```

**Format rules:**
- **H1 title** (`# ...`): First line, becomes scene metadata. Format: `# 第N幕：Title`
- **Separator**: Blank line between every paragraph
- **Dialogue lines**: `**SpeakerName**：Text` — speaker label in bold, followed by a **full-width colon** (`：`) or half-width colon (`:`)
- **Inner thoughts**: Keep parentheticals like `(內心)` or `（內心）` verbatim in the dialogue text — the runtime displays them
- **Narrator**: Use `**旁白**：` for narration
- All paragraphs must be valid `**name**：text` headers (unless `defaultSpeakerId` is set in the orchestrator's `compiler.config.ts`, which treats non-header paragraphs as narration — ask the orchestrator if unsure)

**Important:** The character name in bold must resolve to a character ID or alias defined in `docs/characters.md`. If it doesn't, the compiler will throw an error. Do NOT invent speaker names — if a scene needs a new speaker, flag it to the orchestrator.

**Background cues** — a ` ```bg ` fenced block holds exactly one background id and sets the background starting from the next dialogue entry. The prompt that draws the image is not in the act: it lives in the act's YAML file (below). The background **persists** for all subsequent entries until another `bg` block changes it (standard visual-novel behaviour — you only need a new cue when the scene/location shifts):

````markdown
```bg
branch_1a/b1a_act4_platform_night
```

**李杰**：這裡是哪裡？

**旁白**：風很冷。

```bg
branch_1a/b1a_act4_train_interior
```

**李杰**：車裡好多了。
````

The prompts go in `raw/<storyName>/docs/backgrounds/<act path>.yaml`: the act's own path with `.md` changed to `.yaml` (`branch_1a/act4.md` → `docs/backgrounds/branch_1a/act4.yaml`), one entry per id, in the order the act first shows its shots. Each entry has one field, `prompt`, written as a folded block (`>-`), so a long prompt wraps over several lines in the file and reads back as one paragraph:

````yaml
branch_1a/b1a_act4_platform_night:
  prompt: >-
    train platform at night, cold blue lighting, empty platform

branch_1a/b1a_act4_train_interior:
  prompt: >-
    train interior, warm fluorescent lighting, empty seats
````

- A `bg` cue applies starting from the **next** dialogue entry, and the background **carries forward** to all following entries — no need to repeat it.
- **An id is `<dir>/<sceneId>_<shot>`.** `<dir>` is the act's folder (`_root` for an act at the story root, otherwise the path, e.g. `branch_1a` or `chapter_1`), `<sceneId>` is the compiled scene id from the table in `orchestrating-stories` (`b1a_act4`, `ch1_act4`), and `<shot>` is a short descriptive name in lowercase words joined by `_` (`platform_night`). Never use an `s<N>` shot name for a new shot. The id is also the image's file name and its key in the R2 release, so **never rename an id once its image exists**.
- **Show an existing background again** by writing its id in a new cue, from any act of the story. It needs no YAML entry and makes no new image.
- **Compile errors:** a cue whose id has no entry in any YAML file, a prompt written inside a `bg` block (or a `reuse` line, or a name on the fence), a malformed YAML file, an empty prompt, or an id defined twice. An entry that no cue uses is only a warning.

**Audio cue blocks** — ` ```sfx ` and ` ```bgm ` fenced blocks both attach a cue to the **next** dialogue entry, but behave differently at runtime: an SFX **fires once** at that entry (a one-shot), while BGM playback **persists** from that entry until the next `bgm` block or a `stop`. Each block contains a single lowercase-hyphenated cue key from the story's audio plan; `stop` is reserved for BGM:

````markdown
```sfx
door-open
```

```bgm
dawn-apartment
```

```bgm
stop
```
````

Audio rules:
- **Reuse the exact plan keys** from `docs/audio-plan.json` — never invent variants or aliases.
- **No provider metadata in acts**: no URLs, file paths, provider/model names, prompts, durations, or candidate metadata — those live in the plan.
- **SFX is selective**, not sentence-by-sentence Foley — cue meaningful actions only.
- **BGM only at sustained state/location/mood changes** — not per beat or at arbitrary act boundaries.
- **Silence is valid**: an explicit ` ```bgm stop ` is required to end currently active BGM. Omitting an audio block preserves whatever BGM is currently playing (silence if none is active); it does not stop playback.
- **Recurring identities stay consistent** — the same object, location, or motif always uses the same cue key.
- **Plot-essential information must remain understandable when muted** — never make required story information audio-only.
- **Undefined needed cue**: flag it to the orchestrator to add to the plan instead of inventing a key.
- **One-shot SFX, looping BGM**: every SFX is a single short sound that plays once (a footstep is one step, not a walking loop; no ambience loops). Only BGM loops, so a BGM plan row carries `loop: true`.
- **Name the sound, not the scene**: a key says what is heard (`door-open`, `train-arrives`), so the same sound reuses the same key across scenes.
- **Cues can come before sounds**: a sound lives at `packages/assets/media/<storyId>/sfx/<key>.mp3` or `bgm/<key>.mp3` (see `CLAUDE.md`). A cue with no file yet is not an error: the release warns and plays silence, so write the cues first and add the sounds in a later PR.
- **Sound is Visual mode only**: text mode is silent, so never rely on a sound to carry the story.

**Expression override tags** — put a `[key]` between the bold name and the colon to override the portrait for that line:

```markdown
**李杰** [angry]：妳做什麼！
```

- The tag sits between `**Name**` and the colon: `**Name** [key]：`.
- It overrides the portrait expression for that specific dialogue entry.
- Keys must match entries in the character's Portrait Prompts section in `characters.md` (case-insensitive).
- Unknown keys fall back to `base` (and emit a compiler warning).

**Combining both:**

````markdown
```bg
_root/act1_rooftop_dusk
```

**李杰** [scared]：這是什麼？
````

## Step 3: Style Guide (New Adult 18-25)

The house style guide lives in the **`house-style`** skill — load it. It is the single source of truth for voice register, pacing, POV, tone, and references, and lists reference example acts to read for voice calibration.

**Do not duplicate the guide here.** Always reference the `house-style` skill to prevent drift — load it and read one of its reference example acts to calibrate voice before writing.

## Step 4: Character Resolution

The orchestrator maintains `docs/characters.md` and may configure `canonicalize` / `rolePatterns` in `compiler.config.ts`. As a writer, you only need to know:

- **Use the character's display name or alias exactly as it appears in `characters.md`.** The heading format is `## N. DisplayName（Romaji）` with an optional `- **Aliases**: name1, name2` bullet. Either the display name or any alias works in your `**Name**：` tags.
- **For misspellings or variant spellings**, do NOT fix them yourself — ask the orchestrator to add a `canonicalize` mapping in `compiler.config.ts`. This keeps the source markdown clean.
- **For anonymous/role speakers** (路人甲, 學生A, 神祕女聲), use the label as-is. If the label recurs, the orchestrator may have set up a `rolePatterns` rule to collapse it to a single ID; if you're unsure, ask.
- **Narrator** is always `**旁白**：`. The display name `旁白` must exist in `characters.md` (typically with ID `narrator`).

## Common Mistakes

- **Inventing speaker names**: Every `**name**` must resolve to `characters.md`. If a scene needs a new speaker, flag it to the orchestrator — don't invent.
- **Simplified Chinese characters**: Write in Traditional Chinese (繁體中文) only. NO simplified characters.
- **Drifting from the plan**: Follow the plan document strictly — don't add, remove, or reorder scenes. If the plan seems wrong, flag it; don't silently "fix" it.
- **POV violations**: Stay locked to the assigned POV character. Never reveal information they can't perceive.
- **Purple prose**: The canon uses elevated metaphors sparingly and breaks them with blunt one-line beats. If your narrator blocks run past 3 sentences without a punch, cut.
- **Dated references**: No brand names, no app names, no internet slang, no memes. Use generic modern devices (手機、簡訊) and Taiwanese campus texture instead.
- **Forgetting continuity**: Read the previous act before writing yours. Props, character states, and revealed information must carry forward consistently.
