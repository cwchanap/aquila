# HPA-1346 — E2E path selection (deferred)

**Status:** Parked after [design review](https://github.com/cwchanap/aquila/pull/198#pullrequestreview-6234646516). No workflow or product implementation authorized by this plan until evidence justifies reopening it.
**Linear:** [HPA-1346](https://linear.app/cwchanap/issue/HPA-1346/skip-full-e2e-ci-for-verified-nonruntime-only-changes).
**Base inspected:** [main 82b6a242](https://github.com/cwchanap/aquila/commit/82b6a242d3bba10fa9462c997fb49fb92951f9ea).
**One PR:** [#198](https://github.com/cwchanap/aquila/pull/198) remains the parked draft/decision record. If revived, revise and implement on the same PR, after refreshing main; no second permanent implementation PR.

## 1. Decision: do not implement now

[HPA-1345 / #192](https://github.com/cwchanap/aquila/pull/192) already merged: 2 workers, seven-route warm-up, cancellation of superseded first-attempt PR runs, isolated reruns, frozen dependencies and selective browser installation. Its final-head [run 47713661380](https://github.com/cwchanap/aquila/actions/runs/47713661380) took 14m04s (11m31s Playwright); 339 passed, 43 skipped, six real-Postgres tests passed. This is a historical reference, not a fixed target or a same-SHA comparison.

The Dec 7 local / Dec 8 UTC [review](https://github.com/cwchanap/aquila/pull/198#pullrequestreview-6234646516) replayed the original PNG/root README/planning Markdown allowlist on 90 days of history starting Sep 8:

| Sample (reported by reviewer) | Compared | Would skip |
| --- | ---: | ---: |
| PR workflow runs with executed e2e job | 360 of 378 (18 heads missing locally) | 0 |
| Main push ranges between consecutive workflow runs | 110 | 0 |
| Merged PR file lists (paginated where necessary) | 108 | 0 |

The reviewer used merge-base(main, head)..head for historical PRs and consecutive main push-run ranges; these are historical proxies, not reconstructed per-event merge trees or a complete census. The sets overlap; do not sum them as independent runs. The review reports 31 planning-only PR heads, all already excluded by the existing draft guard. A broader docs/agent allowlist would have skipped eight runs from one PR (roughly 65 runner-minutes) plus one push; not evidence of recurring demand. The whole replay was not independently reproduced during this revision.

Independently checked against GitHub:

- [Compare a2eacce0..7a9d9fcf](https://github.com/cwchanap/aquila/compare/a2eacce0...7a9d9fcf) returns 38 changed files across 26 commits, including acts 15, 16, 17, art-bible and character Markdown. The original nine-PNG last-commit example was not an eligible push; the actual complete range requires E2E. [#176](https://github.com/cwchanap/aquila/pull/176/files) likewise includes runtime story inputs.
- The current [workflow](https://github.com/cwchanap/aquila/blob/82b6a242d3bba10fa9462c997fb49fb92951f9ea/.github/workflows/e2e-tests.yml) already skips draft PRs. Plans and implementation share one PR, so most planning-only changes already cost zero full E2E runs.
- The repository is public and currently uses standard GitHub-hosted Ubuntu runners; their standard Actions usage is free. Runner time can still matter if developers wait for checks, but do not equate runner minutes with direct monetary savings. Zero demonstrated skips do not justify the classifier, fetch overhead on every eligible run, maintenance, or a synthetic Actions test matrix.
- [Active default branch ruleset 10000336](https://github.com/cwchanap/aquila/rules/10000336) was independently retrieved: deletion, non_fast_forward and pull_request rules only; no required_status_checks. Reviewer also reports classic protection returned 404; our connector previously returned 403 for that endpoint, so classic protection was not independently verified. There is no evidence that E2E is a required check. Retain the existing job/name for continuity, not as a claimed merge requirement. Do not modify repository rules.

**Next:** [HPA-1347](https://linear.app/cwchanap/issue/HPA-1347/evaluate-a-preinstalled-playwright-image-to-prevent-e2e-setup-stalls) can proceed now; its measured apt stalls affect actual runs. HPA-1346 is not a functional dependency. No Python classifier, duplicated story list, extra jobs, temporary PRs, production changes, art/SFX or implementation work for HPA-1346 now.

## 2. Reopening gate (conditional; not current scope)

Only revisit after repeated ready-PR or main-push changes that truly do not affect runtime are observed and skipping them would measurably reduce developer wait or billed cost. Before writing code:

1. Replay a narrowly audited allowlist over recent **executed** ready-PR and main-push E2E runs, excluding draft-skipped jobs, and report sample completeness, unique changes vs reruns, and total avoidable job execution time. Prefer exact event SHAs/merge trees and actual push before/after when available; disclose proxy ranges and missing history. Do not count overlapping samples twice.
2. Compare demonstrated benefit against the additional checkout/fetch cost on every run and implementation/maintenance effort. If the benefit remains negligible, keep parked. A hypothetical art-only commit or a broad docs match is insufficient.
3. If warranted, start with docs only. Audit the actual paths that would save runs; exact root README.md, AGENTS.md, CLAUDE.md and verified human-facing root docs Markdown are candidates, not unconditional exemptions. Include narrowly identified .agents documentation only if audited and measurably useful; never blanket-exempt executable agent tooling, unknown paths or all Markdown. Raw story Markdown, prompts, notes, character docs, audio plans, local fixture sources, all media and manifests stay full. Root docs must not be confused with packages/stories/raw/**/docs/**. Compiler code reads the latter.

Defer art indefinitely until actual art-only runs justify a separate policy decision: production R2 story membership can drift, and Seventh Mirror source PNGs are consumed by the local fixture build/verification scripts. Do not maintain a parallel story ID list or prematurely optimize media. Build & Lint, Unit Tests, Visual Release, Media Sync and deployed release checks remain unchanged.

## 3. Minimal conditional implementation sketch

One workflow file only initially: `.github/workflows/e2e-tests.yml`. Preserve the draft guard, existing triggers, concurrency, Postgres service, two workers, warm-up, three browser projects, support and real-Postgres checks, migrations, timeout and report behavior. Classify after checkout and before Setup Bun/Node. No Python module, new action, new job, broad history fetch, raw mode parser, or additional dependency.

Use the tree that the job actually tests: checkout's default PR merge ref with `fetch-depth: 2`, and compare `HEAD^1` (base parent of the synthetic merge commit) to `HEAD`. This reflects the effective complete change to the tested tree, including prior commits and any merge changes, without an unshallow or a moving main ref. Verify the PR checkout really is the event merge SHA and a merge commit with its first parent available; if not, run full. This intentionally replaces the earlier merge-base-to-head proposal; a future head-only checkout invalidates the assumption. For a main push, fetch the event's before commit by SHA with the existing Visual Release pattern (`git fetch --no-tags --depth=1 --filter=blob:none origin "$BEFORE"` when missing) and compare before..HEAD, not HEAD^1; verify event after/checked-out SHA. No pathspec or capped compare API. Missing history or Git failure explicitly falls back to full (unexpected step crash fails normally). Manual dispatch and empty diff run full.

Reuse `git diff --no-renames --name-only "$from" HEAD --` (keep Git's default quoted output for unusual paths; quoted/unrecognized records must never match). Both old and new names of moves are checked. A small anchored, audited Bash allowlist is enough; the following is illustrative, deliberately narrower than the review's proposed blanket docs/.agents rule. Adjust only after the reopening replay and consumer audit.

```bash
# Run only after choosing from by event and confirming the checkout.
if ! changed=$(git -c core.quotePath=true diff --no-renames --name-only "$from" HEAD --); then
  echo "Full E2E: comparison unavailable" >> "$GITHUB_STEP_SUMMARY"
  exit 0
fi
[[ -n "$changed" ]] || exit 0
allow='^(README\.md|AGENTS\.md|CLAUDE\.md|docs/plans/[^/]+\.md)$'
while IFS= read -r path; do
  [[ "$path" =~ $allow ]] || exit 0
done <<< "$changed"
echo decision=skip >> "$GITHUB_OUTPUT"
echo "E2E intentionally skipped: only audited nonruntime documentation changed" >> "$GITHUB_STEP_SUMMARY"
```

The actual workflow should make the full/skip reason clear, without reason-code infrastructure. Guard every later expensive step with `if: steps.selection.outputs.decision != 'skip'`. Preserve `!cancelled() && steps.selection.outputs.decision != 'skip'` on report upload. No output or a missing/misspelled output runs full; a failed selection step is red, not successful skip. Checkout and Postgres startup remain small fixed overhead. Do not use top-level paths-ignore or a separate gate job. Only if the predicate grows beyond a few auditable alternatives consider a zero-import TS helper and add its tests to the existing `packages/e2e/package.json` support-test command; do not add another test framework or CI job.

## 4. Conditional implementation and automated acceptance

None of these are current execution tasks while parked. If reopened and the replay shows benefit:

- [ ] Rebase/refresh this same draft; record the replay decision and consumer audit. Implement the minimal workflow change and inline explanation; verify the small predicate and Git selection with inexpensive local shell/Git fixtures covering docs-only, empty/unknown, mixed earlier runtime + later docs, rename across policy, deleted runtime files, and comparison failure. Manual dispatch always full. No new committed test framework solely for this classifier.
- [ ] GitHub MCP verifies the implementation PR's ready-for-review full run actually completes dependency install, release-gate support tests, migrations, real-Postgres tests and the existing three-project Playwright suite with reports. Preserve #192's concurrency and existing skip conditions. Static review confirms all other workflows unchanged, full-run failures stay failures, and the upload condition preserves diagnostics. Compare actual step overhead with a recent comparable run. No deliberate failing PR or artificial push/temporary branch matrix.
- [ ] No UI changes or mockup. Web/Linux MCP acceptance only: one representative ready reader screenshot visual check using the candidate's existing local fixture/test artifact if available (otherwise capture one via Browser MCP); verify layout/readability. No duplicate app journey, paired desktop/phone comparison or screenshots of Actions pages. Keep screenshot evidence outside source. If MCP cannot obtain the evidence, report the limitation. No human or native gate.
- [ ] After merge, GitHub MCP verifies the first naturally occurring eligible ready docs-only PR or main push: same named executed job, successful intentional skip with summary and no expensive steps; record actual run and saved time in Linear/PR. The implementation PR itself necessarily selects full because it changes the workflow. Do not manufacture PRs or main commits to force a skip. If no qualifying run exists, explicitly record skip behavior as not yet live-verified; do not claim it has saved time or close the tracking item as verified. If it misclassifies, revert/fix promptly.

## 5. Review disposition

Accepted the cost-benefit objection and park decision, reduced conditional design to one workflow, deferred art/list duplication, adopted tested merge-tree diff, removed synthetic CI validation and expensive product walkthrough, corrected the unsupported required-check premise. Kept small cheap local boundary checks rather than relying solely on visually reading a regex, and a single MCP screenshot check for the project's acceptance convention. Kept fallback-to-full for expected Git failures rather than red CI for routine unavailable comparisons. The broad proposed docs/.agents regex is not adopted without a new measured and audited justification. No actual workflow or E2E change made.
