---
name: arranging-story-backgrounds
description: Use when planning or generating visual-novel backgrounds that contain characters (a shared set such as a train carriage, with several named passengers), when a story's backgrounds look inconsistent or repetitive, when writing or editing an `art-bible.md`, background prompts in `docs/backgrounds/*.yaml` and the ` ```bg ` cues that name them in the acts, portrait prompts in `docs/characters.md`, or `image-assets.json`, or when generating background PNGs with Codex or another image agent using reference images.
---

# Arranging Story Backgrounds

## Overview

Some stories need backgrounds **with the cast in them** (a fixed set, a closed cast, many scenes in one place), unlike the older character-free backgrounds. Image models drift on three things: the set's design, who sits where, and the camera. This skill fixes all three with one shared art bible, empty reference images of the set, and a shot list that varies camera and distance on purpose.

It was worked out on the train carriage in `train_adventure` (16 passengers, 14 backgrounds, acts 1-3). The same method fits any one-location ensemble.

## Direction

These are Hapadona's calls for any story whose backgrounds include the cast (`train_adventure` today). They come first; the workflow below is how to meet them.

1. **The cast is in the picture.** Character beats show the characters in them, not an empty set. Atmosphere, establishing or detail inserts may leave the cast out when the shot list calls for it (the headlights in the tunnel). Only the story's named cast appears inside the set: no extra passengers or ghost figures in reflections. Outside it, keep only the bystanders the text describes and the art bible allows (the platform's few commuters: small, far off, out of focus, faceless, never in front of the cast).
2. **Same place, same people, same seats.** Each location's design (for the carriage: seats, poles, doors, end walls) stays identical in every shot of that location, with its own reference images when the story moves somewhere new, and each character keeps one seat and one look, changing only when the text changes it (a jacket taken off) and from then on. A pair that belongs together sits together in every shot (Emi and Li Jie).
3. **Change the camera, not just the people.** Never use the same angle and distance for every shot, and never twice in a row. Mix wide, medium, close-up and inserts, and different angles.
4. **Switch often, and follow the dialogue.** Change the image, to a new shot or by writing an earlier image's id again, when someone who speaks or acts is not in frame (a voice the story keeps unseen, like an announcement, stays off screen), or when the beat or location changes. A shot that already shows everyone in an exchange can carry it (the four students on the platform). Don't hold one image while the text moves on (49 lines on one platform shot was too long). Most holds run 3 to 13 lines.
5. **Show only what the text has shown, when it shows it.** Cue each image on the line where its event happens. The headlights appear when the glow is first described, not during the announcement before it. Don't draw an action the text doesn't describe: the intercom argument is pointing and a raised hand, not a wrist grab.
6. **Show only who the beat needs.** Use the full cast only for establishing and group shots. Groups sit apart, with empty seats between them, so the train feels near-empty and lonely.
7. **No exterior shots of the vehicle.** Show the outside world through windows and open doors, and make it match the act (black windows in the tunnel, the platform right beside the train at a station).
8. **Portraits are transparent cut-outs**, and their faces and outfits are what every background must match. They stop at the chest or waist, so the art bible's Outfits table and one full-body image per character (front and back) fix the trousers, skirts and shoes.
9. **Review before showing.** Check every image zoomed in and the whole set side by side for consistency before asking for approval, and fix drift rather than re-rolling a whole image.

## Where things live

- **Prompts**: one YAML file per act under `packages/stories/raw/<rawDir>/docs/backgrounds/`, at the act's own path (`docs/backgrounds/branch_1b/act4.yaml` for `branch_1b/act4.md`), plus `### Portrait Prompts` in `docs/characters.md`. A YAML file maps each background id to its `prompt`. The act holds only a ` ```bg ` cue with that id, right before the first line of the beat it shows. An id is `<dir>/<sceneId>_<shot>` (`_root/act1_platform_students` for a root act, `branch_1b/b1b_act4_gate` for a scene in a subdirectory), it is also the image's file name and its key in the R2 release, and it never changes once the image exists. Showing an image again means writing its id in another cue: no new entry, no new image. `bun compile:stories` joins each cue to its prompt and writes `packages/stories/src/generated/<rawDir>/image-assets.json` (`portraits[]` and `backgrounds[]`, each with a `key`, a `path` and a `prompt`). Edit the YAML, not the generated JSON: the next compile overwrites it. See the `writing-story-acts` skill for the cue and YAML format and the `orchestrating-stories` skill for the pipeline.
- **Art bible**: `packages/stories/raw/<rawDir>/docs/art-bible.md`. One file that is the single source of truth for the set, the seating plan, the outfits, the camera angles, the window views and the shot list. Every prompt must agree with it.
- **Files**: save each image at the `path` its manifest entry gives, under `packages/assets/media/` (for example `<storyId>/backgrounds/_root/act1_s0.png` or `<storyId>/backgrounds/branch_1b/b1b_act4_s0.png`). Portraits are `.../characters/<id>/base.png` (transparent), and the reference images (the empty sets and the full-body `outfit_<characterId>.png` images) go in `.../backgrounds/_reference/`.
- **Delivery**: media under `packages/assets/media/` is DVC-tracked, one target per output directory: `characters.dvc`, `backgrounds/_root.dvc`, one `backgrounds/<branch>.dvc` per tracked branch directory, and `backgrounds/_reference.dvc`. Pull every pointer whose directory you are about to edit (a branch shot and an outfit reference belong to different targets, and neither pull restores the other), then `dvc add` each changed directory, `dvc push` and `git add` each moved pointer (never `git add -f`). Merging the PR publishes the art to R2 and makes it live through the `Visual Release` workflow (see Authoring Sources and Generated Asset Delivery in `CLAUDE.md`), except that `_reference` changes never trigger that workflow and are excluded from its selection and hydration, so reference images remain DVC-backed authoring inputs and are not part of runtime releases; wiring it into the reader is separate work. Once the cast-inclusive release is active on R2, add the story's id to `CAST_INCLUSIVE_BACKGROUND_STORY_IDS` in `packages/stories/src/story-metadata.ts` so the reader doesn't draw the speaker's portrait over a background that already shows them. The flag covers the whole story, so scenes still on character-free art lose their portraits too.

## Workflow

### 1. Write the art bible first

It needs six parts:

1. **Cast**: the exact count and names. "Exactly N passengers, no extras inside the train" stops the model inventing passengers. If a location outside the set has bystanders the text describes (the platform's commuters), say how many and how they look (small, far off, faceless).
2. **The set**: one paragraph per location that every prompt in that location reuses word for word (materials, colours, fixtures, doors, no ads or text).
3. **Seating plan**: who sits where, group by group (see Seating below).
4. **Outfits**: one row per cast member, head to toe (top and hair, bottoms and shoes, anything carried). Portraits stop at the chest or waist, so without this table every prompt invents the legs and the lower half drifts from shot to shot (Asuka's jeans turned into a skirt).
5. **Camera angles**: a small fixed set, each with its own empty reference image, plus the seat order as it appears on screen from each angle (a view from the far end flips left and right).
6. **Window views per act**: what shows outside, per act, so the same window never changes meaning.

### 2. Make the empty references and get them approved

For each location, generate the set with **no people** from each fixed angle, first one from that location's master, then the others with the master as a reference so the design is identical. Check every one against the master (seat fabric, poles, straps, ceiling, floor, doors, end walls) before any scene is generated. Get the person who owns the look to approve them. A wrong reference poisons every scene.

Shots that can show legs or feet also need a **full-body image** per character: one opaque 1536x1024 image, the front view on the left and the back view on the right, on a plain light-grey backdrop. Make it from the portrait (image 1, "recreate image 1 exactly, extend to a full-length standing figure, change nothing above the waist") plus the character's Outfits row; the face follows the portrait. Approve these like the set references.

### 3. Write the shot list

A table of beat, framing, and who is in view, for each background.

- **Vary the camera and the distance on purpose.** Never run the same framing twice in a row. Repeating one wide eye-level view down the carriage made every scene feel like the same picture. Use a ladder of distance (extreme wide, wide, medium, close-up, detail insert) and of angle (down the length, reverse, across the aisle, three-quarter diagonal, low, high or tilted, over-the-shoulder, window-level).
- **Cut to whoever is talking.** Walk the act line by line: when a character speaks or acts and is not in frame, cut (a voice the story keeps unseen, like an announcement, needs no cut), either to an existing image (write its id again) or to a new shot. One image held for dozens of lines while new people are introduced (the train_adventure platform held 49 lines) reads as a slideshow that stopped. Most beats land between 3 and 13 lines per image.
- **Show only the people the beat needs.** Not every scene needs the whole cast. Use the full cast only for establishing and group-panic shots. Keep a character who belongs in one spot (such as a loner in a corner) out of shots where that spot isn't in frame.
- **Don't draw the outside of the set** if it never matched the interior. Show the outside through windows and open doors.
- **Match the story**: read the act text around each block before staging it: who is present, awake, standing or moving, and what the windows show at that moment. The first station shot had passengers at the open door before the story moves anyone.

### 4. Seat people in groups, with empty seats between

A near-empty last train is the model that works. People in a group sit side by side and touch. **Groups are separated by at least two or three empty seats.** Packing sixteen people shoulder to shoulder along the benches reads as a group photo, makes faces tiny, and kills the lonely mood.

- A pair that matters (a protagonist and the character they bond with) sits together in the end seat against the partition, in the same order in every shot.
- Write the order **near to far from each camera**, and also "on screen from the right edge going left". Models reverse orders constantly, so say it twice, two ways.

### 5. Write each prompt

For each new shot:

1. **Pick the id**: `<dir>/<sceneId>_<shot>`, with a short descriptive shot name in lowercase words joined by `_` (`branch_1a/branch_2a/branch_3a/b1a_b2a_b3a_act19_side_by_side`). New shots never get an unnamed `s<N>` id. Never rename an id once its PNG exists: that renames the file and needs a new release.
2. **Cue it in the act**, right before the first line of the beat it shows: a ` ```bg ` block holding only the id.
3. **Add the entry** to the act's YAML file (`docs/backgrounds/<act path>.yaml`), in the order the act first shows its shots, with the prompt as a folded block (`prompt: >-`). Write the prompt with the skeleton below.
4. **Show an image again** by writing its id in a new cue. No YAML entry, no new image.
5. **Fix a prompt** by editing only its YAML entry, and keep the entry in step with the approved image so a regenerate gives the same result.
6. **Compile** with `bun compile:stories`. A cue with an unknown id, or a prompt left in the act, fails the compile; an entry that no act uses is a warning.

The prompt itself: same skeleton every time, in this order: the set sentence from the art bible, the camera and distance, the window view for the act, the people with a one-line look each (hair, outfit, props, and the bottoms and shoes whenever legs or feet can show) in order of position, what each is doing, the empty-seat statement, and the closing "only the people named here are in view, no other passengers, no text, no logo, 16:9" (outside the set, name any bystanders the art bible allows). The look lines must match the portraits and the Outfits table, except where the art bible documents a scene state for that shot (see References): then the scene's clothing wins.

### 6. Generate

Generate with Codex (`codex exec` and its built-in image tool) on the machine that has it, never with Python or PIL placeholders; the `generating-images-with-cli` skill covers the mechanics where it is installed. Codex is good enough for backgrounds, portraits and full-body images: don't switch to the OpenAI Images API (paid) unless Hapadona asks for it. For backgrounds:

- **References**: attach the empty set reference **first** (where a location has none, the approved shot the art bible names instead), then one image for each person named in that shot: their portrait, or their full-body image instead whenever the shot can show legs or feet (it has the same face and upper body, so never send both). Tell the model the set reference fixes the set's **design only**, that the camera angle and distance must follow the prompt, not the reference, and that the people images fix faces and outfits only: the expression, pose and what each person holds or carries come from the prompt. The Outfits table and the full-body image are the baseline: where the art bible documents a scene state that differs (Emi's robe in act 10, Tomoko's torn skirt in branch 1b), write that clothing in the prompt and treat the scene's state as the truth; the image then fixes only that person's identity for the overridden clothing. Without the camera line a "close-up" comes back as another wide shot.
- **Prepare references**: flatten transparent portraits onto a neutral grey, resize portraits to about 384x576 and set references to about 836x470. Full-body images are already opaque; shrink them to about half size (768x512), which keeps both views readable. Smaller references keep runs fast and stable.
- **Output**: opaque 16:9 PNG (Codex returned 1672x941), the same size for the whole set.
- **Parallelism**: three or four runs at once. The image tool may refuse more than about five referenced images in one call and then retry with fewer, so a crowded shot can silently lose references. A full-body image counts as one, which leaves about four people next to the set reference: send the people nearest the camera and give everyone else's bottoms and shoes in words from the Outfits table. If faces drift, check the log.
- **Quota**: the image allowance is limited and varies. We hit it after about ten images in one session and ran about twenty in another without hitting it. The error carries `resets_at` (and `usage_limit_reached`). Stop, push what passed, and say when it resets. Don't retry in a loop, and stop any runs already queued so they don't keep failing.

### 7. Review every image, zoomed in

Open each image, then crop and enlarge the parts that matter. A contact sheet of the whole set at the end shows drift in design, colour and style.

Per shot:

- the **framing** matches the prompt (angle and distance, not just the people);
- **exactly the named people**, no extras, including reflections in black windows (outside the set, only the bystanders the art bible allows);
- every face matches its portrait, every garment in view matches the Outfits table (the bottoms and shoes too whenever legs or feet show), or the scene's documented clothing state where the art bible gives one, and similar characters stay distinct (two dark-haired young men; make sure the one with glasses has them);
- the **order** along each bench is as written (for the people the shot list puts in frame), and each group is separated by clear empty seats;
- the set matches the reference (fabric, poles, straps, ceiling, doors, end wall);
- the **window view** is right for the act and no window shows the wrong world;
- moons or other sky details match the rest of the act;
- no readable text, except signs the story wants (a station sign with the exact characters).

Across the set, on the contact sheet:

- follow each character through every scene they appear in and check their markers (glasses, hood, hairstyle, props); a drift often shows only next to another scene;
- check each group's order against the approved wide shot, and check mirrored layouts (which side the partition or door is on);
- if the frame shows a group's seats, the group should be in them, small and out of focus is enough (unless the shot list makes it a cast-free insert).

### 8. Fix, don't re-roll

Pass the **image being fixed first** (the latest accepted image: the approved one, or the first render of a shot that has none yet) and say "recreate image 1 exactly, change only X", then list X. Name positions as they appear on screen. Every pass redraws the whole frame and softens it (act3_s4 visibly lost sharpness over three chained passes), so each retry of the same defect starts again from that same image, never from the previous retry. Allow two retries per defect, then accept it and record it. If a redraw fixes the defect but softens the frame, composite it over just the changed area of the latest accepted image with a feathered mask instead of keeping the whole redraw. An accepted fix becomes the image the next defect starts from, so a later fix can't bring back what an earlier one removed; when several defects are open, ask for them together in one pass. After each accepted fix, recheck the earlier ones. A full re-roll changes everything you had already approved.

## Failure modes we hit

| Symptom                                                                    | Fix                                                                                                                          |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Group order reversed (students, couple, family)                            | State the order near to far **and** on-screen left to right, with each look. Retry from the latest accepted image (Step 8).  |
| People packed together, groups touching                                    | Add "at least three empty cushions between every pair of groups" and say it once more at the end of the prompt.              |
| A named person missing, or a duplicate                                     | Spell out the headcount per bench and name the missing person with their look.                                               |
| Ghost figures in window reflections                                        | Say "the window glass shows no reflections of people". Asking for the cast's reflections paints see-through doubles.         |
| City skyline in a tunnel or fantasy window                                 | Say what the window shows and also what it must not show ("no city, no buildings, no lights").                               |
| Full moon where the story has crescents, or a moon in a forest-only window | Describe the moon as a thin sickle, say the disc is dark, and say "no moon" for windows that shouldn't have one.             |
| Close-up comes back as a wide shot                                         | Add "the camera angle and distance follow the prompt, not the reference".                                                    |
| A support character who looks like the lead                                | Give each a clear marker (glasses, hairstyle) and put both portraits in the references.                                      |
| Trousers, skirt or shoes invented or changed between shots                 | Send the person's full-body image and name the bottoms and shoes from the Outfits table. A portrait stops at the chest.      |
| A laughing face, a phone or a bag copied from a reference into the shot    | State the expression and what hands hold, and say "no bag, no strap" where the beat has none. References carry their own.    |
| The set's end wall or doors drift                                          | Describe the end wall in the set sentence and in the check list.                                                             |
| Outside view of the vehicle never matches                                  | Don't draw one. Use windows and open doors.                                                                                  |

## Delivery

- Commit a pointer with `git add` after `dvc add` and a successful `dvc push`, and push in batches (for example every four images) so a reviewer can look as you go. Use one pointer commit per target in each batch: if a target's pointer changed in several commits, squash those commits before pushing or push each revision separately. The pre-push hook refuses a pointer whose data is not on the remote.
- Keep the art bible and the shot list in step with the final images. If a prompt change was needed to get a good result, put it back into the shot's YAML entry so a regenerate gives the same result.
- When a character's look changes, change it in one PR everywhere it lives: the `base` portrait prompt in `docs/characters.md` and the portrait itself, the Outfits row and the character's full-body image, and every prompt in `docs/backgrounds/` that names the old clothes (search that folder), then redraw the shots that show them. The portrait prompt covers the upper body only; the Outfits row is the head-to-toe source.
- Portraits are generated on a plain backdrop and cut out to transparent PNG (1024x1536 RGBA) with `rembg` using the `birefnet-general` model; `isnet-anime` leaves dark clothing semi-transparent.
