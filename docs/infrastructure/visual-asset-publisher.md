# Immutable visual asset publisher (HPA-230)

This runbook operates the visual-novel publisher in
`@aquila/infra-cloudflare`. It plans and encodes local authoring assets, creates
content-addressed runtime objects and immutable manifests, verifies stored
candidates, and changes only a target's `current.json` pointer during activation
or rollback.

## Safety boundary

- Omitted `--destination` means `local`, never R2. Local commands require
  `--destination-root`; R2 commands reject it.
- `plan`, `verify`, and `releases` never write. `mirror-preview` creates or
  reuses one immutable preview manifest and never writes a pointer.
- Objects and release manifests are create-only. Existing paths are reused only
  after exact body and required metadata verification. The publisher never
  performs compensating deletion.
- `current.json` is the only mutable runtime object. Every mutation uses a fresh
  opaque ETag snapshot, a strictly monotonic `publishedAt`, and conditional CAS.
- Production confirmation protects pointer mutation. Production candidate
  creation with `--no-activate`, mirroring, verification, and listing do not
  require confirmation.
- Production is encoded exactly once. Preview receives the exact production
  manifest bytes; there is no preview-to-production copy command.

## Publishing from GitHub Actions

The `Visual Release` workflow (`.github/workflows/visual-release.yml`) runs the
production publish for you, using the same release credentials as `Media Sync`.
It needs no manual step after a merge.

- **On merge.** Every push to `main` that touches
  `packages/assets/media/<story>/backgrounds.dvc`, `characters.dvc` or a split
  `backgrounds/**/*.dvc`/`characters/**/*.dvc` pointer publishes and activates
  that story's visual release; a change to `sfx.dvc`/`bgm.dvc` or a split
  `sfx/**/*.dvc`/`bgm/**/*.dvc` pointer does the same for its audio release
  (`publish --confirm-production`), then checks the public CDN serves the exact
  manifest. It always builds from the tip of `main`, so re-running an old run
  cannot bring older art back. `the_seventh_mirror` is skipped and refused for
  manual runs: it follows the preview pointers and goes through the release
  gate. Reference images (`backgrounds/_reference.dvc` and the payloads under
  it) neither trigger it nor are pulled.
- **Sources and credentials.** The release job pulls only the selected story's
  publishable pointers (`dvc pull -j 4 -- <pointers>`) with the read-only
  Drive service account in `GDRIVE_CREDENTIALS_DATA`, then requires
  `dvc status --json -- <same pointers>` to be exactly `{}`. A missing secret,
  pointer or object fails the run before anything is encoded or published. A
  story selected for a visual release with no publishable pointer fails rather
  than publishing nothing; an audio `plan` with no sound pointer still reports
  the omitted cues, while an audio `publish`/push refuses rather than create a
  silent release. `rollback` reads only R2: it installs no DVC and uses
  no Drive credential. A forced push (history rewrite) never publishes by
  itself; a manual dispatch still can. DVC credentials are local overrides in
  the run's workspace, separate from the R2 release credentials, and are
  exposed only to the pull step. Before creating the Viewer service-account
  key, enable the Google Drive API in its GCP project: a disabled API makes
  every copy fail however the credentials are formatted.
- **By hand.** Actions, Visual Release, Run workflow. `publish` releases the art
  on the branch you pick, which is how to go live before a merge (Vercel
  previews read the production release). `plan` runs the same source and target
  selection, reports the release-plan JSON and never writes, activates, rolls
  back or verifies the CDN. `rollback` with a `release_id` returns
  to an earlier release. A merge after a manual publish of the same art is a
  no-op after verification. The last run for a story wins: a manual
  publish from a branch stays live until the next run for that story, and
  re-running an old merge run publishes `main`'s art again.
- **Rolling back.** The run summary shows the previous release ID. Before
  selecting `rollback`, check that the target manifest covers every cue the
  deployed story uses for that media type. CDN verification checks assets
  listed in the manifest and cannot detect missing story cues. If a cue is
  missing, deploy a compatible story revision first or choose a release that
  includes it. Then run the workflow with the story, media type and release ID.
- **Time.** The first publish of an unindexed release and the first publish
  with a new encoder fingerprint encode every image. Allow about 50 minutes
  for a full `train_adventure` run. Later runs can reuse unchanged images
  from the live release. Runs for the same story queue one at a time.
  Different stories run in parallel.
- **Failure.** A conflict fails the run and leaves the live release as it was.
  A storage error while the pointer is written can have an unknown outcome (the
  write may have landed), so check which release is live with `releases` before
  assuming the previous one still is. Immutable objects already written are
  kept; re-run the workflow.

### DVC cutover: reconciling releases after the merge

Branches cut before the migration still store payloads in Git, and a diff that
removes ~1,900 binaries is large enough that GitHub's push path filters can
miss a pointer file. Do not assume the merge triggers every required
publication:

1. Before the freeze, record the intended state: each story's live release id
   and manifest sha256, the seven voice `index.json` sha256 values, and a
   publisher `plan` per story/kind from the hydrated baseline. Pause queued or
   running `Visual Release` / `Media Sync` runs.
2. Merge, then read the actual `Visual Release` and `Media Sync` runs the merge
   triggered. Compare each plan/report/publish report with the recorded
   baseline.
3. For any story or kind without a matching run, dispatch `Visual Release`
   with `action: plan` first (`media: visual`/`audio`) and compare the report
   with the baseline. Dispatch `action: publish` only for a release that is
   missing a required publication; record "no-op, identical release id" with
   that plan as proof when the live release already matches. The production
   visual stories are `train_adventure`, `day_4012`, `demon_lord_is_hiring`,
   `elevator_game`, `three_am_laundromat` and `one_pot_before_dawn`;
   `the_seventh_mirror` stays on its preview-only gate. For audio, the
   legitimate no-source `plan` case is `train_adventure` (cues but no sound
   pointer); a story with no audio plan, such as `day_4012`, exits 2 and is
   not a missing-publication signal.
4. For a missing `Media Sync` run, dispatch it with `dry_run` (the default)
   and compare the keys it reports creating or updating with the baseline.
   When the report names intended changes, follow it with a production
   `Media Sync` dispatch on `main` with `dry_run` explicitly false so those
   changes go live; a dry run on its own leaves them unpublished. A dry run
   proves a no-op only when it succeeds with an empty
   created/updated list and zero conflicts: an immutable voice conflict skips
   the mutable phase, including the index comparisons, and fails the run, so
   such a report proves nothing. Investigate and resolve every conflict, then
   re-run the dry run until it is conflict-free, before recording the no-op or
   dispatching the normal sync.
5. Ordinary pointer changes later are small enough for the path filters. Keep
   manual dispatch for exceptional diffs, and never publish from a forced
   history-rewrite push. The Seventh Mirror stays on its preview-only gate.

> Migration evidence scope: the clean pointer-only checkout used by the
> migration PR proves lint, unit tests and the build without DVC or Drive
> credentials. The full CI matrix and Playwright run in a pointer-only
> checkout remain the phase 3 acceptance gate and are not part of that local
> proof.

## What gets published

There is no per-story release plan. The publisher reads the story's generated
`image-assets.json` and publishes every background and portrait whose source
file exists under `--source-root`; assets without art yet are omitted, and a
story with no art at all is refused. `plan` reports the included and omitted
counts, so check them before publishing. `--plan <file>` remains only for test
fixtures that publish a chosen subset (CI and the smoke seed).

## Reusing live visual assets

Both `plan` and `publish` still read every included source and check coverage.
The publisher matches each type-qualified identity, source SHA-256 and encoder
fingerprint (policy ID, sharp and libvips versions, platform and architecture)
against the target's live manifest and its encoding index. It verifies each
stored variant's metadata, digest, format and dimensions before reuse. A
missing or mismatched variant triggers a fresh encode of the whole image.
Conflicting immutable objects still block publication. Progress on stderr
distinguishes `reuse` from `encode`. Both count completed images.

After deep verification, `publish` can create a small immutable index under
`vn/encoding-cache/v1/<manifest-sha256>/<index-sha256>.json`. It contains
only digests bound to that manifest. Several source sets can produce the same
manifest, so each set gets its own index. The index is separate from runtime
manifests, release IDs and report counts. A runtime no-op can populate a
missing index. Missing, corrupt or unreadable indexes fall back to encoding.
A read-only `plan` never populates the cache.

`publish` verifies the stored index even if it already exists or another
publisher wins the create race. A write or verification failure produces an
`encoding/cache-write` warning without blocking activation. If the warning
persists, use its `safePath` in the JSON report to fetch that exact index.
Compare the SHA-256 of the raw bytes with the filename minus `.json`. If
they differ, delete only that corrupt index and republish the same inputs to
the same target. Leave sibling indexes intact. If the digest matches or the
read fails, check storage access and metadata before retrying.

## Credentials and configuration

Run from the repository root with the locked dependencies installed. Source
root precedence is `--source-root`, then `AQUILA_ASSET_SOURCE_ROOT`, then
`packages/assets/media`. Authoring media is DVC-tracked, so hydrate the
selected story's pointers first (`dvc pull` on its
`backgrounds.dvc`/`characters.dvc` or split
`backgrounds/**/*.dvc`/`characters/**/*.dvc`, and on `sfx.dvc`/`bgm.dvc` or
split `sfx/**/*.dvc`/`bgm/**/*.dvc` for audio). A pointer with no checked-out
output fails with the exact pull command instead of publishing an empty or
partial release.

R2 uses the committed delivery configuration in
`packages/infra-cloudflare/r2-delivery.config.json` and one shared scoped
release credential pair with Object Read & Write access to both buckets:

```text
R2_RELEASE_ACCESS_KEY_ID
R2_RELEASE_SECRET_ACCESS_KEY
```

Missing either value is configuration exit `1`; the command does not fall back
to local storage. Delivery remains public and source remains a private archive;
the bucket separation is preserved even though the credential pair is shared.
Never expose these values in `PUBLIC_*` variables, shell tracing, reports,
artifacts, or workflow summaries.

## Local no-write plan

The checked-in smoke fixture is preview-only and is suitable for local command
validation before HPA-231. `plan` reads, decodes, and encodes every included
source and inspects the destination, but it performs no destination writes.

```bash
mkdir -p .tmp
REPOSITORY_ROOT=$(pwd)
bun --filter @aquila/infra-cloudflare assets -- plan \
  --story the_seventh_mirror \
  --environment preview \
  --preview-id local-check \
  --plan "$REPOSITORY_ROOT/packages/infra-cloudflare/src/publisher/__fixtures__/smoke-release-plan.v1.json" \
  --source-root "$REPOSITORY_ROOT/packages/assets/media" \
  --destination local \
  --destination-root .tmp/aquila-assets \
  --json > .tmp/plan-report.json
```

Production planning derives the plan from the art on disk, so the production
command omits `--plan` (the preview smoke check above uses a fixture plan):

```bash
bun --filter @aquila/infra-cloudflare assets -- plan \
  --story the_seventh_mirror \
  --environment production \
  --source-root "$REPOSITORY_ROOT/packages/assets/media" \
  --destination local \
  --destination-root .tmp/aquila-assets \
  --json > .tmp/production-plan-report.json
```

## Production candidate and exact preview mirror

Create and verify the immutable production candidate without touching the
production pointer. Save the one JSON document from stdout exactly as shown:

```bash
mkdir -p .tmp
REPOSITORY_ROOT=$(pwd)
bun --filter @aquila/infra-cloudflare assets -- publish \
  --story the_seventh_mirror \
  --environment production \
  --source-root "$REPOSITORY_ROOT/packages/assets/media" \
  --destination r2 \
  --no-activate \
  --json > .tmp/publish-report.json
```

Derive all subsequent identifiers from that retained report. Do not copy them
from progress text or reconstruct the manifest checksum:

```bash
RELEASE_ID=$(bun -e 'const value = await Bun.file(process.argv[1]).json(); if (typeof value.releaseId !== "string") throw new Error("missing releaseId"); console.log(value.releaseId)' .tmp/publish-report.json)
MANIFEST_SHA256=$(bun -e 'const value = await Bun.file(process.argv[1]).json(); if (typeof value.manifestSha256 !== "string") throw new Error("missing manifestSha256"); console.log(value.manifestSha256)' .tmp/publish-report.json)
```

Mirror the exact production manifest bytes into the isolated preview namespace:

```bash
PREVIEW_ID=hpa-230-gate
bun --filter @aquila/infra-cloudflare assets -- mirror-preview \
  --story the_seventh_mirror \
  --release "$RELEASE_ID" \
  --preview-id "$PREVIEW_ID" \
  --expect-manifest-sha256 "$MANIFEST_SHA256" \
  --destination r2 \
  --json > .tmp/mirror-report.json
```

The mirror command deep-verifies production before its create-only preview
manifest write, reuses only byte-identical existing bytes and metadata, and
deep-verifies the preview result. Shared `vn/objects/` bodies are not copied.

## Activate and verify preview

Activation is source-independent: it does not read the catalog, plan, source
root, or encoder.

```bash
bun --filter @aquila/infra-cloudflare assets -- activate \
  --story the_seventh_mirror \
  --environment preview \
  --preview-id "$PREVIEW_ID" \
  --release "$RELEASE_ID" \
  --expect-manifest-sha256 "$MANIFEST_SHA256" \
  --destination r2 \
  --json > .tmp/preview-activate-report.json

bun --filter @aquila/infra-cloudflare assets -- verify \
  --story the_seventh_mirror \
  --environment preview \
  --preview-id "$PREVIEW_ID" \
  --release "$RELEASE_ID" \
  --expect-manifest-sha256 "$MANIFEST_SHA256" \
  --destination r2 \
  --deep \
  --json > .tmp/preview-verify-report.json
```

The publisher `verify` command proves stored bytes, metadata, canonical identity,
dimensions, and policy through R2. HPA-229's credential-free public verifier
still owns the deployed host's CORS, cache rules, pointer headers, public object
responses, and source-key isolation:

```bash
bun --filter @aquila/infra-cloudflare verify
```

That verifier intentionally targets the pre-existing HPA-229 `smoke` preview.
The HPA-230 gate does not seed that fixture and does not treat this public check
as proof of its run-scoped candidate. HPA-233 owns complete public
preview-domain and browser verification for the retained run-scoped candidate.

## Activate production after approval

Only after HPA-233 approves the retained release ID and manifest checksum:

```bash
bun --filter @aquila/infra-cloudflare assets -- activate \
  --story the_seventh_mirror \
  --environment production \
  --release "$RELEASE_ID" \
  --expect-manifest-sha256 "$MANIFEST_SHA256" \
  --confirm-production the_seventh_mirror \
  --destination r2 \
  --json > .tmp/production-activate-report.json
```

This command deep-verifies the retained production candidate and changes only
`vn/stories/the_seventh_mirror/current.json`. It never re-encodes.

## Unchanged rerun and no-op

An unchanged candidate-only publish can skip encoding when the candidate is
live and indexed. It performs no writes when all immutable objects, the
manifest and the matching index already exist.

```bash
bun --filter @aquila/infra-cloudflare assets -- publish \
  --story the_seventh_mirror \
  --environment production \
  --source-root "$REPOSITORY_ROOT/packages/assets/media" \
  --destination r2 \
  --no-activate \
  --json > .tmp/unchanged-report.json

bun -e 'const value = await Bun.file(process.argv[1]).json(); if (value.status !== "no-op") throw new Error(`expected no-op, got ${value.status}`)' .tmp/unchanged-report.json
```

Exit `0` covers both `success` and `no-op`; automation must inspect `status`,
`actions`, and `pointer.changed` rather than infer a write from the exit code.

## List, rollback, reactivation, and concurrency

List canonical release manifests using exact key grammar, optionally deep
verifying every object:

```bash
bun --filter @aquila/infra-cloudflare assets -- releases \
  --story the_seventh_mirror \
  --environment preview \
  --preview-id "$PREVIEW_ID" \
  --destination r2 \
  --deep \
  --json > .tmp/releases-report.json
```

Rollback is also source-independent and writes a new monotonic pointer; it never
copies old `current.json` bytes:

```bash
# Replace both values with the digests from the retained JSON report.
ROLLBACK_RELEASE_ID="sha256-RETAINED_RELEASE_DIGEST"
ROLLBACK_MANIFEST_SHA256="RETAINED_MANIFEST_BYTE_DIGEST"
bun --filter @aquila/infra-cloudflare assets -- rollback \
  --story the_seventh_mirror \
  --environment preview \
  --preview-id "$PREVIEW_ID" \
  --release "$ROLLBACK_RELEASE_ID" \
  --expect-manifest-sha256 "$ROLLBACK_MANIFEST_SHA256" \
  --destination r2 \
  --json > .tmp/rollback-report.json
```

Use `--reactivate` only when intentionally writing a new monotonic pointer for
the already-active release. A stale pointer snapshot returns exit `4` and status
`conflict`; the immutable candidate remains safe. Re-run normally after
reviewing the newly active release. For an exceptional deliberate replacement,
add `--override-concurrent-pointer`: the publisher rereads the pointer,
reverifies the selected candidate, and attempts one refreshed CAS. It never
writes unconditionally. Production reactivation or override still requires the
exact `--confirm-production` value.

## Reports, exits, and privacy

With `--json`, stdout contains exactly one `PublisherReportV1` document. Human
progress and diagnostics use stderr. Retain JSON reports as release evidence,
but review any new report fields before artifact upload.

| Exit | Meaning                                                         |
| ---: | --------------------------------------------------------------- |
|    0 | success or no-op                                                |
|    1 | CLI or configuration error                                      |
|    2 | input, coverage, source, encoding, or integrity failure         |
|    3 | storage or network failure                                      |
|    4 | conditional pointer concurrency conflict                        |
|    5 | activation/rollback target, clock-skew, or pointer-time failure |

Publisher reports, runtime manifests, pointer documents, object metadata, and
workflow evidence must not contain prompts, provider data, credentials, private
bucket identifiers, absolute source paths, or raw SDK requests.

## Interruption, retention, and cleanup

Failure before pointer CAS can leave verified immutable objects or manifests.
They are safe retained candidates and may already be shared by another release;
do not delete them as compensation. Retry after fixing the cause. Pointer-only
rollback preserves both the newer and older immutable releases. Garbage
collection is a separate, explicitly reviewed operation.

Temporary `.tmp` reports and local destination data contain no credentials, but
may contain public release identities and paths. Remove them locally when their
evidence-retention window ends. Never use a broad recursive cleanup target.
The only R2 deletion for publisher recovery is the confirmed corrupt encoding
index described above. Never delete runtime objects, manifests or pointers.
