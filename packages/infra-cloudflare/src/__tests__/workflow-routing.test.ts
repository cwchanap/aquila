import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const workflowFile = (name: string) =>
    fileURLToPath(
        new URL(`../../../../.github/workflows/${name}`, import.meta.url)
    );
const visualRelease = workflowFile('visual-release.yml');
const mediaSync = workflowFile('media-sync.yml');
const zeros = '0'.repeat(40);
const hasDvc = spawnSync('dvc', ['--version']).status === 0;
const realGit = spawnSync('bash', ['-c', 'command -v git'], {
    encoding: 'utf8',
}).stdout.trim();
const realGrep = spawnSync('bash', ['-c', 'command -v grep'], {
    encoding: 'utf8',
}).stdout.trim();

const dirs: string[] = [];

afterEach(() => {
    for (const dir of dirs.splice(0))
        rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
}

/** The dedented `run:` body of one step in a workflow. */
function stepScript(file: string, name: string): string {
    const lines = readFileSync(file, 'utf8').split('\n');
    const start = lines.indexOf(`      - name: ${name}`);
    if (start < 0) throw new Error(`no step "${name}" in ${file}`);
    const run = lines.findIndex(
        (line, index) => index > start && line === '        run: |'
    );
    if (run < 0) throw new Error(`step "${name}" has no run block`);
    const body: string[] = [];
    for (let index = run + 1; index < lines.length; index += 1) {
        const line = lines[index];
        if (line.trim() === '') {
            body.push('');
            continue;
        }
        if (line.length - line.trimStart().length < 10) break;
        body.push(line.slice(10));
    }
    while (body.length > 0 && body[body.length - 1] === '') body.pop();
    return body.join('\n');
}

/** One step's YAML block, for step-level assertions. */
function stepBlock(file: string, name: string): string {
    const text = readFileSync(file, 'utf8');
    const start = text.indexOf(`      - name: ${name}\n`);
    if (start < 0) throw new Error(`no step "${name}" in ${file}`);
    const next = text.indexOf('\n      - name: ', start + 1);
    return text.slice(start, next < 0 ? undefined : next);
}

/** Runs a step body the way Actions runs a bash step. */
function run(
    script: string,
    cwd: string,
    env: Record<string, string>
): ReturnType<typeof spawnSync> {
    const file = join(tempDir('workflow-script-'), 'step.sh');
    writeFileSync(file, script);
    // A developer or agent shell may already export the Drive secret. Each case
    // decides for itself whether it is set, so never inherit it.
    const inherited = { ...process.env };
    delete inherited.GDRIVE_CREDENTIALS_DATA;
    return spawnSync('bash', ['-eo', 'pipefail', file], {
        cwd,
        encoding: 'utf8',
        env: { ...inherited, ...env },
    });
}

describe('workflow step environment', () => {
    it('does not leak an inherited Drive secret into the child script', () => {
        const previous = process.env.GDRIVE_CREDENTIALS_DATA;
        process.env.GDRIVE_CREDENTIALS_DATA = 'inherited-secret';
        try {
            const result = run(
                'printf "%s" "${GDRIVE_CREDENTIALS_DATA-unset}"',
                tempDir('workflow-cwd-'),
                {}
            );

            expect(result.status).toBe(0);
            expect(result.stdout).toBe('unset');
        } finally {
            if (previous === undefined) {
                delete process.env.GDRIVE_CREDENTIALS_DATA;
            } else {
                process.env.GDRIVE_CREDENTIALS_DATA = previous;
            }
        }
    });
});

type GitRepo = { root: string; origin: string };

function git(root: string, ...args: string[]): string {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    if (result.status !== 0) {
        throw new Error(
            `git ${args.join(' ')} failed: ${result.stderr || result.stdout}`
        );
    }
    return result.stdout.trim();
}

function makeRepo(): GitRepo {
    const origin = tempDir('workflow-origin-');
    git(origin, 'init', '-q', '--bare');
    const root = tempDir('workflow-repo-');
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'user.email', 'test@example.com');
    git(root, 'config', 'user.name', 'Test');
    git(root, 'remote', 'add', 'origin', origin);
    return { root, origin };
}

function commit(
    repo: GitRepo,
    files: Record<string, string | null>,
    message = 'change'
): string {
    for (const [path, content] of Object.entries(files)) {
        const target = join(repo.root, path);
        if (content === null) {
            git(repo.root, 'rm', '-q', '--', path);
            continue;
        }
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, content);
    }
    git(repo.root, 'add', '-A');
    git(repo.root, 'commit', '-qm', message);
    return git(repo.root, 'rev-parse', 'HEAD');
}

function publish(repo: GitRepo): void {
    git(repo.root, 'push', '-q', 'origin', 'main');
}

/** Runs the Visual Release selector for a push and returns its releases. */
function pickReleases(
    repo: GitRepo,
    before: string,
    head: string,
    extra: Record<string, string> = {}
) {
    const output = join(tempDir('workflow-output-'), 'github-output');
    const result = run(
        stepScript(visualRelease, 'Pick the releases to publish'),
        repo.root,
        {
            GITHUB_OUTPUT: output,
            EVENT_NAME: 'push',
            INPUT_STORY: '',
            INPUT_MEDIA: '',
            BEFORE_SHA: before,
            HEAD_SHA: head,
            ...extra,
        }
    );
    const line = existsSync(output)
        ? readFileSync(output, 'utf8').match(/^releases=(.+)$/m)
        : null;
    return { result, releases: line ? JSON.parse(line[1]) : undefined };
}

/** Runs the Media Sync routing step for a push or pull request. */
function syncMode(
    repo: GitRepo,
    before: string,
    head: string,
    extra: Record<string, string> = {}
) {
    const output = join(tempDir('workflow-output-'), 'github-output');
    const eventName = extra.EVENT_NAME ?? 'push';
    const result = run(
        stepScript(mediaSync, 'Choose the sync mode'),
        repo.root,
        {
            GITHUB_OUTPUT: output,
            EVENT_NAME: eventName,
            BEFORE_SHA: before,
            PR_BASE_SHA: eventName === 'pull_request' ? before : '',
            HEAD_SHA: head,
            ...extra,
        }
    );
    const text = existsSync(output) ? readFileSync(output, 'utf8') : '';
    return {
        result,
        output: text,
        checkOnly: text.includes('check_only=true'),
    };
}

function fakeDvc(): { dir: string; log: string; calls: () => string[] } {
    const dir = tempDir('workflow-bin-');
    const log = join(dir, 'dvc.log');
    writeFileSync(
        join(dir, 'dvc'),
        [
            '#!/bin/sh',
            'printf "%s\\n" "$*" >> "$DVC_LOG"',
            'if [ "$1" = "remote" ]; then mkdir -p .dvc; : > .dvc/config.local; fi',
            'if [ "$1" = "get-url" ]; then',
            '  if [ ! -f "$2" ]; then echo "missing object $2" >&2; exit 1; fi',
            '  cp "$2" "$3"',
            '  exit 0',
            'fi',
            'if [ "$1" = "pull" ] && [ "${DVC_PULL_EXIT:-0}" != "0" ]; then exit "$DVC_PULL_EXIT"; fi',
            'if [ "$1" = "status" ]; then',
            '  if [ "${DVC_STATUS_EXIT:-0}" != "0" ]; then exit "$DVC_STATUS_EXIT"; fi',
            '  status_json="${DVC_STATUS_JSON-}"',
            '  if [ -z "$status_json" ]; then status_json="{}"; fi',
            '  printf "%s" "$status_json"',
            'fi',
            'exit 0',
            '',
        ].join('\n'),
        { mode: 0o755 }
    );
    return {
        dir,
        log,
        calls: () =>
            existsSync(log)
                ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean)
                : [],
    };
}

function shellQuote(value: string): string {
    return `'${value.replace(/'/g, `'\\''`)}'`;
}

function fakeCurl(
    responses: Record<string, { status: string; body?: string }>
): { dir: string; calls: () => string[] } {
    const dir = tempDir('workflow-curl-');
    const log = join(dir, 'curl.log');
    const cases: string[] = [];
    let index = 0;
    for (const [url, response] of Object.entries(responses)) {
        const body = join(dir, `body-${index}`);
        index += 1;
        writeFileSync(body, response.body ?? '');
        cases.push(
            `${shellQuote(url)}) status=${shellQuote(response.status)}; body=${shellQuote(body)} ;;`
        );
    }
    writeFileSync(
        join(dir, 'curl'),
        [
            '#!/bin/sh',
            `printf "%s\n" "$*" >> ${shellQuote(log)}`,
            'out=',
            'url=',
            'while [ "$#" -gt 0 ]; do',
            '  if [ "$1" = "--output" ]; then out="$2"; shift 2; continue; fi',
            '  url="$1"',
            '  shift',
            'done',
            'case "$url" in',
            ...cases,
            '*) echo "unexpected curl url $url" >&2; exit 2 ;;',
            'esac',
            'cp "$body" "$out"',
            'printf "%s" "$status"',
            'exit 0',
            '',
        ].join('\n'),
        { mode: 0o755 }
    );
    return {
        dir,
        calls: () =>
            existsSync(log)
                ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean)
                : [],
    };
}

function failingRm(): string {
    const dir = tempDir('workflow-rm-');
    writeFileSync(
        join(dir, 'rm'),
        ['#!/bin/sh', 'echo "rm: cannot remove" >&2', 'exit 5', ''].join('\n'),
        { mode: 0o755 }
    );
    return dir;
}

/** The targets of one `dvc pull`/`dvc status` call, sorted. */
function targetList(calls: string[], command: string): string[] {
    const call = calls.find(entry => entry.startsWith(`${command} `));
    if (!call) throw new Error(`no dvc ${command} call in ${calls.join('; ')}`);
    const list = call.split(' -- ')[1];
    if (!list) throw new Error(`dvc ${command} has no targets: ${call}`);
    return list.split(' ').sort();
}

function pointerTree(files: string[]): GitRepo {
    const repo = makeRepo();
    for (const path of files) {
        const target = join(repo.root, path);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, 'outs:\n');
    }
    return repo;
}

describe('Visual Release pointer selection', () => {
    it('maps whole and split visual pointers to their stories', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, {
            'packages/assets/media/day_4012/backgrounds.dvc': 'outs: a',
            'packages/assets/media/train_adventure/backgrounds/branch_1a.dvc':
                'outs: b',
        });
        publish(repo);

        const { result, releases } = pickReleases(repo, base, tip);

        expect(result.status).toBe(0);
        expect(releases).toEqual([
            { story: 'day_4012', media: 'visual' },
            { story: 'train_adventure', media: 'visual' },
        ]);
    });

    it('ignores reference pointers and reference payloads', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, {
            'packages/assets/media/train_adventure/backgrounds/_reference.dvc':
                'outs: ref',
            'packages/assets/media/day_4012/backgrounds/_reference/a.png':
                'ref',
        });
        publish(repo);

        const { result, releases } = pickReleases(repo, base, tip);

        expect(result.status).toBe(0);
        expect(releases).toEqual([]);
    });

    it('maps sound pointers to an audio release', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, {
            'packages/assets/media/three_am_laundromat/sfx.dvc': 'outs: sfx',
            'packages/assets/media/day_4012/bgm.dvc': 'outs: bgm',
        });
        publish(repo);

        const { releases } = pickReleases(repo, base, tip);

        expect(releases).toEqual([
            { story: 'day_4012', media: 'audio', soundAtHead: true },
            { story: 'three_am_laundromat', media: 'audio', soundAtHead: true },
        ]);
    });

    it('selects the story of a deleted pointer too', () => {
        const repo = makeRepo();
        const base = commit(repo, {
            'packages/assets/media/day_4012/characters.dvc': 'outs: cast',
        });
        const tip = commit(repo, {
            'packages/assets/media/day_4012/characters.dvc': null,
        });
        publish(repo);

        const { releases } = pickReleases(repo, base, tip);

        expect(releases).toEqual([{ story: 'day_4012', media: 'visual' }]);
    });

    it('records a nested split sound pointer at the pushed head', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, {
            'packages/assets/media/train_adventure/sfx/chapter_1/door.mp3.dvc':
                'outs: door',
        });
        publish(repo);

        const { releases } = pickReleases(repo, base, tip);

        expect(releases).toEqual([
            { story: 'train_adventure', media: 'audio', soundAtHead: true },
        ]);
    });

    it('marks the deletion of a nested split sound pointer', () => {
        const repo = makeRepo();
        const base = commit(repo, {
            'packages/assets/media/train_adventure/sfx/chapter_1/door.mp3.dvc':
                'outs: door',
        });
        const tip = commit(repo, {
            'packages/assets/media/train_adventure/sfx/chapter_1/door.mp3.dvc':
                null,
        });
        publish(repo);

        const { releases } = pickReleases(repo, base, tip);

        expect(releases).toEqual([
            { story: 'train_adventure', media: 'audio', deletedSound: true },
        ]);
    });

    it('dedupes stories across commits and skips the Seventh Mirror', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        commit(repo, {
            'packages/assets/media/day_4012/backgrounds.dvc': 'outs: one',
        });
        const tip = commit(repo, {
            'packages/assets/media/day_4012/backgrounds.dvc': 'outs: two',
            'packages/assets/media/elevator_game/characters.dvc': 'outs: cast',
            'packages/assets/media/the_seventh_mirror/backgrounds.dvc':
                'outs: sm',
        });
        publish(repo);

        const { releases } = pickReleases(repo, base, tip);

        expect(releases).toEqual([
            { story: 'day_4012', media: 'visual' },
            { story: 'elevator_game', media: 'visual' },
        ]);
    });

    it('selects nothing for an unrelated change', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, { 'src/app.ts': 'changed' });
        publish(repo);

        const { releases } = pickReleases(repo, base, tip);

        expect(releases).toEqual([]);
    });

    it('dispatches the requested story and refuses the Seventh Mirror', () => {
        const repo = makeRepo();
        const output = join(tempDir('workflow-output-'), 'github-output');
        const script = stepScript(
            visualRelease,
            'Pick the releases to publish'
        );
        const dispatch = (story: string) =>
            run(script, repo.root, {
                GITHUB_OUTPUT: output,
                EVENT_NAME: 'workflow_dispatch',
                INPUT_STORY: story,
                INPUT_MEDIA: 'audio',
                BEFORE_SHA: '',
                HEAD_SHA: '',
            });

        const ok = dispatch('day_4012');
        const refused = dispatch('the_seventh_mirror');

        expect(ok.status).toBe(0);
        expect(readFileSync(output, 'utf8')).toContain(
            'releases=[{"story":"day_4012","media":"audio"}]'
        );
        expect(refused.status).not.toBe(0);
    });

    it('fails instead of emitting releases when the pushed tree cannot be read', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, {
            'packages/assets/media/day_4012/sfx.dvc': 'outs: sfx',
        });
        publish(repo);

        // Fail only the tree scan, the way a partial clone would. The selector
        // must abort rather than silently drop soundAtHead from the release.
        const fakeGit = tempDir('workflow-git-');
        writeFileSync(
            join(fakeGit, 'git'),
            [
                '#!/bin/sh',
                'if [ "$1" = "ls-tree" ]; then exit 128; fi',
                `exec "${realGit}" "$@"`,
                '',
            ].join('\n'),
            { mode: 0o755 }
        );

        const { result, releases } = pickReleases(repo, base, tip, {
            PATH: `${fakeGit}:${process.env.PATH ?? '/usr/bin:/bin'}`,
        });

        expect(result.status).not.toBe(0);
        expect(releases).toBeUndefined();
    });

    it('treats a grep no-match as an empty mark, not a failure', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, {
            'packages/assets/media/day_4012/sfx.dvc': 'outs: sfx',
        });
        publish(repo);

        // grep exits 1 when nothing matches. That must read as "no stories"
        // and still emit the release matrix (here empty), not abort the step.
        const fakeGrep = tempDir('workflow-grep-');
        writeFileSync(
            join(fakeGrep, 'grep'),
            [
                '#!/bin/sh',
                'for arg in "$@"; do',
                '  if [ "$arg" = "-vx" ]; then cat >/dev/null; exit 1; fi',
                'done',
                `exec "${realGrep}" "$@"`,
                '',
            ].join('\n'),
            { mode: 0o755 }
        );

        const { result, releases } = pickReleases(repo, base, tip, {
            PATH: `${fakeGrep}:${process.env.PATH ?? '/usr/bin:/bin'}`,
        });

        expect(result.status).toBe(0);
        expect(result.stdout).toContain('Stories with changed sound: none');
        expect(result.stdout).toContain(
            'Stories with sound at the pushed head: none'
        );
        expect(releases).toEqual([]);
    });

    it.each(['sed', 'sort'])(
        'fails instead of emitting releases when %s fails to filter',
        command => {
            const repo = makeRepo();
            const base = commit(repo, { 'src/app.ts': 'base' });
            const tip = commit(repo, {
                'packages/assets/media/day_4012/sfx.dvc': 'outs: sfx',
            });
            publish(repo);

            // A failing filter must stop the step: an empty mark would let
            // the release publish without its soundAtHead guard.
            const fakeBin = tempDir(`workflow-${command}-`);
            writeFileSync(
                join(fakeBin, command),
                '#!/bin/sh\ncat >/dev/null\nexit 4\n',
                { mode: 0o755 }
            );

            const { result, releases } = pickReleases(repo, base, tip, {
                PATH: `${fakeBin}:${process.env.PATH ?? '/usr/bin:/bin'}`,
            });

            expect(result.status).not.toBe(0);
            expect(releases).toBeUndefined();
        }
    );
});

describe('Media Sync routing', () => {
    it('routes story and voice inputs to the check-only mode', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, {
            'packages/stories/raw/train_adventure/act1.md': '# act',
            'packages/stories/src/voice/index.ts': 'code',
            'packages/stories/src/stories/choice-utils.ts': 'code',
            'packages/stories/src/types.ts': 'code',
        });
        publish(repo);

        const { result, checkOnly } = syncMode(repo, base, tip);

        expect(result.status).toBe(0);
        expect(checkOnly).toBe(true);
    });

    it('syncs when an ending-list input changes', () => {
        for (const input of [
            'packages/stories/raw/trainAdventure/notes/zh.md',
            'packages/stories/src/compiler/compile.ts',
            'packages/stories/src/catalog.ts',
        ]) {
            const repo = makeRepo();
            const base = commit(repo, { 'src/app.ts': 'base' });
            const tip = commit(repo, { [input]: 'changed' });
            publish(repo);

            const { result, checkOnly } = syncMode(repo, base, tip);

            expect(result.status, input).toBe(0);
            expect(checkOnly, input).toBe(false);
        }
    });

    it('syncs when voice, cover or ending media changed with the inputs', () => {
        for (const media of [
            'packages/assets/voice/day_4012.dvc',
            'packages/assets/media/day_4012/covers.dvc',
            'packages/assets/media/day_4012/endings.dvc',
            'packages/assets/media/day_4012/endings/b1a_act4.png',
            'packages/infra-cloudflare/src/media-sync.ts',
        ]) {
            const repo = makeRepo();
            const base = commit(repo, { 'src/app.ts': 'base' });
            const tip = commit(repo, {
                'packages/stories/raw/train_adventure/act1.md': '# act',
                [media]: 'changed',
            });
            publish(repo);

            const { result, checkOnly } = syncMode(repo, base, tip);

            expect(result.status, media).toBe(0);
            expect(checkOnly, media).toBe(false);
        }
    });

    it('syncs when only an endings pointer changed', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, {
            'packages/assets/media/day_4012/endings.dvc': 'outs: endings',
        });
        publish(repo);

        const { result, checkOnly } = syncMode(repo, base, tip);

        expect(result.status).toBe(0);
        expect(checkOnly).toBe(false);
    });

    it('syncs on a new main history instead of diffing against nothing', () => {
        const repo = makeRepo();
        const { result, checkOnly } = syncMode(repo, zeros, zeros);

        expect(result.status).toBe(0);
        expect(checkOnly).toBe(false);
    });

    it('validates a pull request without publishing', () => {
        const repo = makeRepo();
        const output = join(tempDir('workflow-output-'), 'github-output');
        const result = run(
            stepScript(mediaSync, 'Choose the sync mode'),
            repo.root,
            {
                GITHUB_OUTPUT: output,
                EVENT_NAME: 'pull_request',
                BEFORE_SHA: zeros,
                PR_BASE_SHA: zeros,
                HEAD_SHA: zeros,
            }
        );

        expect(result.status).toBe(0);
        expect(readFileSync(output, 'utf8')).toContain('validate_only=true');
        expect(readFileSync(output, 'utf8')).not.toContain('check_only=true');
    });

    it('routes pull-request voice inputs to check-only validation', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, {
            'packages/stories/raw/train_adventure/act1.md': '# act',
        });
        publish(repo);

        const { result, output, checkOnly } = syncMode(repo, base, tip, {
            EVENT_NAME: 'pull_request',
        });

        expect(result.status).toBe(0);
        expect(output).toContain('validate_only=true');
        expect(checkOnly).toBe(true);
    });

    it('diffs a synchronize pull request against its base, not the prior tip', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const previousTip = commit(repo, {
            'packages/assets/voice/day_4012.dvc': 'outs: voice',
        });
        const tip = commit(repo, { 'docs/readme.md': 'docs' });
        publish(repo);

        const { result, output, checkOnly } = syncMode(repo, previousTip, tip, {
            EVENT_NAME: 'pull_request',
            PR_BASE_SHA: base,
        });

        expect(result.status).toBe(0);
        expect(output).toContain('validate_only=true');
        expect(checkOnly).toBe(false);
    });

    it('fails instead of guessing when the previous tip cannot be read', () => {
        const repo = makeRepo();
        const { result } = syncMode(repo, 'f'.repeat(40), zeros);

        expect(result.status).not.toBe(0);
    });
});

/** The sound flags the release matrix passes to hydration. */
function soundFlags(release: {
    deletedSound?: boolean;
    soundAtHead?: boolean;
}): Record<string, string> {
    return {
        SOUND_DELETED: String(release.deletedSound ?? ''),
        SOUND_AT_HEAD: String(release.soundAtHead ?? ''),
    };
}

const visualPointers = [
    'packages/assets/media/day_4012/backgrounds.dvc',
    'packages/assets/media/day_4012/characters.dvc',
    'packages/assets/media/day_4012/sfx.dvc',
    'packages/assets/media/train_adventure/characters.dvc',
    'packages/assets/media/train_adventure/characters/_reference.dvc',
    'packages/assets/media/train_adventure/backgrounds/_reference.dvc',
    'packages/assets/media/train_adventure/backgrounds/branch_1a.dvc',
];

describe('Visual Release hydration', () => {
    const script = () => stepScript(visualRelease, 'Hydrate the story sources');
    // Actions sets GITHUB_EVENT_NAME for every step, so a test process started
    // by a push would otherwise read "push" here. Keep the default explicit;
    // the publishing tests below set the event they exercise.
    const env = (
        dvc: ReturnType<typeof fakeDvc>,
        extra: Record<string, string> = {},
        runnerTemp = tempDir('workflow-runner-')
    ): Record<string, string> => ({
        PATH: `${dvc.dir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
        DVC_LOG: dvc.log,
        RUNNER_TEMP: runnerTemp,
        GITHUB_EVENT_NAME: '',
        GDRIVE_CREDENTIALS_DATA: '{"type":"service_account"}',
        ...extra,
    });

    it('pulls only the selected story and kind, excluding reference backgrounds', () => {
        const repo = pointerTree(visualPointers);
        const dvc = fakeDvc();
        const result = run(script(), repo.root, {
            ...env(dvc),
            STORY: 'train_adventure',
            MEDIA: 'visual',
        });

        expect(result.status).toBe(0);
        const expected = [
            'packages/assets/media/train_adventure/backgrounds/branch_1a.dvc',
            'packages/assets/media/train_adventure/characters.dvc',
            'packages/assets/media/train_adventure/characters/_reference.dvc',
        ].sort();
        expect(targetList(dvc.calls(), 'pull')).toEqual(expected);
        expect(targetList(dvc.calls(), 'status --json')).toEqual(expected);
        expect(dvc.calls().join('\n')).not.toContain('day_4012');
        expect(dvc.calls().join('\n')).not.toContain('backgrounds/_reference');
        expect(
            dvc.calls().filter(call => call.startsWith('remote modify'))
        ).toHaveLength(2);
    });

    it('pulls nested split visual pointers', () => {
        const repo = pointerTree([
            'packages/assets/media/train_adventure/characters.dvc',
            'packages/assets/media/train_adventure/backgrounds/branch_1b/branch_2a.dvc',
            'packages/assets/media/train_adventure/backgrounds/_reference/outfits/mio.dvc',
        ]);
        const dvc = fakeDvc();
        const result = run(script(), repo.root, {
            ...env(dvc),
            STORY: 'train_adventure',
            MEDIA: 'visual',
        });

        expect(result.status).toBe(0);
        const expected = [
            'packages/assets/media/train_adventure/backgrounds/branch_1b/branch_2a.dvc',
            'packages/assets/media/train_adventure/characters.dvc',
        ].sort();
        expect(targetList(dvc.calls(), 'pull')).toEqual(expected);
        expect(targetList(dvc.calls(), 'status --json')).toEqual(expected);
    });

    it('pulls nested split audio pointers', () => {
        const repo = pointerTree([
            'packages/assets/media/train_adventure/sfx/chapter_1/door.mp3.dvc',
            'packages/assets/media/train_adventure/bgm/chapter_1/theme.mp3.dvc',
        ]);
        const dvc = fakeDvc();
        const result = run(script(), repo.root, {
            ...env(dvc),
            STORY: 'train_adventure',
            MEDIA: 'audio',
        });

        expect(result.status).toBe(0);
        const expected = [
            'packages/assets/media/train_adventure/bgm/chapter_1/theme.mp3.dvc',
            'packages/assets/media/train_adventure/sfx/chapter_1/door.mp3.dvc',
        ].sort();
        expect(targetList(dvc.calls(), 'pull')).toEqual(expected);
        expect(targetList(dvc.calls(), 'status --json')).toEqual(expected);
    });

    it('fails on a non-clean scoped status', () => {
        const repo = pointerTree(visualPointers);
        const dvc = fakeDvc();
        const result = run(script(), repo.root, {
            ...env(dvc, {
                DVC_STATUS_JSON:
                    '{"packages/assets/media/day_4012/backgrounds":[]}',
            }),
            STORY: 'day_4012',
            MEDIA: 'visual',
        });

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('Scoped DVC status is not clean');
        expect(dvc.calls().some(call => call.startsWith('pull'))).toBe(true);
    });

    it('leaves no Drive credential behind after a successful hydration', () => {
        const repo = pointerTree(visualPointers);
        const dvc = fakeDvc();
        const runnerTemp = tempDir('workflow-runner-');
        const result = run(script(), repo.root, {
            ...env(dvc, {}, runnerTemp),
            STORY: 'day_4012',
            MEDIA: 'visual',
        });

        expect(result.status).toBe(0);
        expect(existsSync(join(runnerTemp, 'gdrive-credentials.json'))).toBe(
            false
        );
        expect(existsSync(join(repo.root, '.dvc/config.local'))).toBe(false);
    });

    it('leaves no Drive credential behind after a failed hydration', () => {
        const repo = pointerTree(visualPointers);
        const dvc = fakeDvc();
        const runnerTemp = tempDir('workflow-runner-');
        const result = run(script(), repo.root, {
            ...env(
                dvc,
                {
                    DVC_STATUS_JSON:
                        '{"packages/assets/media/day_4012/sfx":[]}',
                },
                runnerTemp
            ),
            STORY: 'day_4012',
            MEDIA: 'visual',
        });

        expect(result.status).not.toBe(0);
        expect(existsSync(join(runnerTemp, 'gdrive-credentials.json'))).toBe(
            false
        );
        expect(existsSync(join(repo.root, '.dvc/config.local'))).toBe(false);
    });

    it('keeps the original failure status when cleanup also fails', () => {
        const repo = pointerTree(visualPointers);
        const dvc = fakeDvc();
        const rm = failingRm();
        const result = run(script(), repo.root, {
            ...env(dvc, { DVC_STATUS_EXIT: '7' }),
            PATH: `${rm}:${dvc.dir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
            STORY: 'day_4012',
            MEDIA: 'visual',
        });

        expect(result.status).toBe(7);
        expect(result.stderr).toContain(
            'Could not remove the Drive credential'
        );
    });

    it('fails a successful step when cleanup fails', () => {
        const repo = pointerTree(visualPointers);
        const dvc = fakeDvc();
        const rm = failingRm();
        const result = run(script(), repo.root, {
            ...env(dvc),
            PATH: `${rm}:${dvc.dir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
            STORY: 'day_4012',
            MEDIA: 'visual',
        });

        expect(result.status).toBe(1);
        expect(result.stderr).toContain(
            'Could not remove the Drive credential'
        );
    });

    it('fails before pulling when the Drive secret is missing', () => {
        const repo = pointerTree(visualPointers);
        const dvc = fakeDvc();
        const rest = env(dvc);
        delete rest.GDRIVE_CREDENTIALS_DATA;
        const result = run(script(), repo.root, {
            ...rest,
            STORY: 'day_4012',
            MEDIA: 'visual',
        });

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('GDRIVE_CREDENTIALS_DATA is not set');
        expect(dvc.calls()).toEqual([]);
    });

    it('refuses a visual release with no publishable target', () => {
        const repo = pointerTree([
            'packages/assets/media/day_4012/sfx.dvc',
            'packages/assets/media/day_4012/backgrounds/_reference.dvc',
        ]);
        const dvc = fakeDvc();
        const result = run(script(), repo.root, {
            ...env(dvc),
            STORY: 'day_4012',
            MEDIA: 'visual',
        });

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('refusing a visual release');
        expect(dvc.calls()).toEqual([]);
    });

    it('lets a manual audio plan skip hydration for a story without sound pointers', () => {
        const repo = pointerTree(visualPointers);
        const dvc = fakeDvc();
        const result = run(script(), repo.root, {
            ...env(dvc),
            STORY: 'train_adventure',
            MEDIA: 'audio',
        });

        expect(result.status).toBe(0);
        expect(dvc.calls()).toEqual([]);
    });

    it('lets a manual audio plan skip hydration when the media folder is absent', () => {
        const repo = pointerTree(visualPointers);
        const dvc = fakeDvc();
        const result = run(script(), repo.root, {
            ...env(dvc),
            STORY: 'no_media_story',
            MEDIA: 'audio',
        });

        expect(result.status).toBe(0);
        expect(dvc.calls()).toEqual([]);
    });

    it('fails a push-selected audio job when the media folder is absent', () => {
        const repo = pointerTree(visualPointers);
        const dvc = fakeDvc();
        const result = run(script(), repo.root, {
            ...env(dvc),
            GITHUB_EVENT_NAME: 'push',
            STORY: 'no_media_story',
            MEDIA: 'audio',
        });

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain(
            'Refusing to publish a silent audio release'
        );
        expect(dvc.calls()).toEqual([]);
    });

    it('fails a push-selected audio job with no sound pointers before it can publish', () => {
        const repo = pointerTree(visualPointers);
        // With the Drive secret present the refusal still stands: zero sources
        // would create and activate a silent audio release over the live one.
        const dvc = fakeDvc();
        const withSecret = run(script(), repo.root, {
            ...env(dvc),
            GITHUB_EVENT_NAME: 'push',
            STORY: 'train_adventure',
            MEDIA: 'audio',
        });
        expect(withSecret.status).not.toBe(0);
        expect(withSecret.stderr).toContain(
            'Refusing to publish a silent audio release'
        );
        expect(dvc.calls()).toEqual([]);

        // Without the secret the job reports the real blocker, and still never
        // reaches DVC or the publish step.
        const secretlessDvc = fakeDvc();
        const rest = env(secretlessDvc);
        delete rest.GDRIVE_CREDENTIALS_DATA;
        const secretless = run(script(), repo.root, {
            ...rest,
            GITHUB_EVENT_NAME: 'push',
            STORY: 'train_adventure',
            MEDIA: 'audio',
        });
        expect(secretless.status).not.toBe(0);
        expect(secretless.stderr).toContain(
            'GDRIVE_CREDENTIALS_DATA is not set'
        );
        expect(secretless.stderr).toContain(
            'Refusing to publish a silent audio release'
        );
        expect(secretlessDvc.calls()).toEqual([]);
    });

    it('fails a manual publish of an audio release with no sound pointers', () => {
        const repo = pointerTree(visualPointers);
        const dvc = fakeDvc();
        const result = run(script(), repo.root, {
            ...env(dvc),
            GITHUB_EVENT_NAME: 'workflow_dispatch',
            ACTION_MODE: 'publish',
            STORY: 'train_adventure',
            MEDIA: 'audio',
        });

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain(
            'Refusing to publish a silent audio release'
        );
        expect(dvc.calls()).toEqual([]);
    });

    it('keeps the no-audio plan no-op for a manual dispatch', () => {
        const repo = pointerTree(visualPointers);
        const dvc = fakeDvc();
        const rest = env(dvc);
        delete rest.GDRIVE_CREDENTIALS_DATA;
        const result = run(script(), repo.root, {
            ...rest,
            GITHUB_EVENT_NAME: 'workflow_dispatch',
            ACTION_MODE: 'plan',
            STORY: 'train_adventure',
            MEDIA: 'audio',
        });

        expect(result.status).toBe(0);
        expect(dvc.calls()).toEqual([]);
    });

    it('refuses an audio release marked as deleting the last sound pointer', () => {
        const repo = pointerTree(visualPointers);
        const dvc = fakeDvc();
        const result = run(script(), repo.root, {
            ...env(dvc, { SOUND_DELETED: 'true' }),
            STORY: 'train_adventure',
            MEDIA: 'audio',
        });

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('deleted the last sound pointer');
        expect(dvc.calls()).toEqual([]);
    });

    it('blocks the audio release that deleting the last sound pointer schedules', () => {
        const repo = makeRepo();
        const base = commit(repo, {
            'packages/assets/media/day_4012/backgrounds.dvc': 'outs: art',
            'packages/assets/media/day_4012/sfx.dvc': 'outs: sfx',
            'packages/assets/media/day_4012/bgm.dvc': 'outs: bgm',
        });
        // The story folder stays (art remains); only its sound disappears.
        const tip = commit(repo, {
            'packages/assets/media/day_4012/sfx.dvc': null,
            'packages/assets/media/day_4012/bgm.dvc': null,
        });
        publish(repo);

        // The selector still schedules the audio release, marked as a deletion.
        const { releases } = pickReleases(repo, base, tip);
        expect(releases).toEqual([
            { story: 'day_4012', media: 'audio', deletedSound: true },
        ]);

        // Hydrating the checked-out tree finds no sound pointer and refuses.
        const dvc = fakeDvc();
        const result = run(script(), repo.root, {
            ...env(dvc, soundFlags(releases[0])),
            STORY: 'day_4012',
            MEDIA: 'audio',
        });

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('deleted the last sound pointer');
        expect(dvc.calls()).toEqual([]);
    });

    it('refuses a generated .gitignore edit for a story that never had sound on push', () => {
        const repo = makeRepo();
        const base = commit(repo, {
            'packages/assets/media/day_4012/backgrounds.dvc': 'outs: art',
        });
        const tip = commit(repo, {
            'packages/assets/media/day_4012/sfx/.gitignore': '/sfx\n',
        });
        publish(repo);

        const { releases } = pickReleases(repo, base, tip);
        expect(releases).toEqual([{ story: 'day_4012', media: 'audio' }]);

        // Real Actions push runs set GITHUB_EVENT_NAME=push, and the fail-closed
        // check below refuses zero-pointer publishing runs before any publish.
        const dvc = fakeDvc();
        const result = run(script(), repo.root, {
            ...env(dvc, soundFlags(releases[0])),
            GITHUB_EVENT_NAME: 'push',
            STORY: 'day_4012',
            MEDIA: 'audio',
        });

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain(
            'Refusing to publish a silent audio release'
        );
        expect(dvc.calls()).toEqual([]);
    });

    it('refuses when a later push deleted the sound this release expected', () => {
        const repo = makeRepo();
        const base = commit(repo, {
            'packages/assets/media/day_4012/backgrounds.dvc': 'outs: art',
            'packages/assets/media/day_4012/sfx.dvc': 'outs: sfx',
        });
        // Push A: a generated .gitignore edit, no deletion mark, but the
        // story still had sound in A's own tree.
        const pushA = commit(repo, {
            'packages/assets/media/day_4012/sfx/.gitignore': '/sfx\n',
        });
        // Push B deletes the last sound pointer before A's release runs.
        commit(repo, { 'packages/assets/media/day_4012/sfx.dvc': null });
        publish(repo);

        // A's selection carries no deletion mark but records the head sound.
        const { releases } = pickReleases(repo, base, pushA);
        expect(releases).toEqual([
            { story: 'day_4012', media: 'audio', soundAtHead: true },
        ]);

        // A's release checks out the current main tip (post-B): zero pointers.
        const dvc = fakeDvc();
        const result = run(script(), repo.root, {
            ...env(dvc, soundFlags(releases[0])),
            STORY: 'day_4012',
            MEDIA: 'audio',
        });

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('checked-out main tip');
        expect(dvc.calls()).toEqual([]);
    });

    it('pulls sound pointers for an audio release', () => {
        const repo = pointerTree([
            'packages/assets/media/day_4012/sfx.dvc',
            'packages/assets/media/day_4012/bgm.dvc',
            'packages/assets/media/day_4012/backgrounds.dvc',
        ]);
        const dvc = fakeDvc();
        const result = run(script(), repo.root, {
            ...env(dvc),
            STORY: 'day_4012',
            MEDIA: 'audio',
        });

        expect(result.status).toBe(0);
        expect(targetList(dvc.calls(), 'pull')).toEqual([
            'packages/assets/media/day_4012/bgm.dvc',
            'packages/assets/media/day_4012/sfx.dvc',
        ]);
        expect(dvc.calls().join('\n')).not.toContain('backgrounds.dvc');
    });

    it('fails for a story without a media folder', () => {
        const repo = pointerTree(visualPointers);
        const dvc = fakeDvc();
        const result = run(script(), repo.root, {
            ...env(dvc),
            STORY: 'no_such_story',
            MEDIA: 'visual',
        });

        expect(result.status).not.toBe(0);
        expect(dvc.calls()).toEqual([]);
    });

    it('skips Drive entirely for a rollback', () => {
        for (const step of [
            'Setup Python',
            'Install uv',
            'Install DVC',
            'Hydrate the story sources',
        ])
            expect(stepBlock(visualRelease, step)).toContain(
                "if: inputs.action != 'rollback'"
            );
        const rollback = stepBlock(visualRelease, 'Roll back');
        expect(rollback).not.toContain('GDRIVE_CREDENTIALS_DATA');
        expect(rollback).not.toContain('dvc ');
    });
});

function voicePointer(dirHash: string, path = 'day_4012'): string {
    return [
        'outs:',
        `- md5: ${dirHash}.dir`,
        '  size: 12',
        '  nfiles: 2',
        '  hash: md5',
        `  path: ${path}`,
        '',
    ].join('\n');
}

function dvcConfig(remote: string): string {
    return [
        '[core]',
        '    remote = gdrive_storage',
        `['remote "gdrive_storage"']`,
        `    url = ${remote}`,
        '    gdrive_acknowledge_abuse = true',
        '',
    ].join('\n');
}

function writeDvcManifest(
    remote: string,
    entries: Array<{ md5: string; relpath: string }>
): string {
    const body = JSON.stringify(entries);
    const dirHash = createHash('md5').update(body).digest('hex');
    const object = join(
        remote,
        'files',
        'md5',
        dirHash.slice(0, 2),
        `${dirHash.slice(2)}.dir`
    );
    mkdirSync(dirname(object), { recursive: true });
    writeFileSync(object, body);
    return dirHash;
}

function pullRequestVoiceFixture(
    baseEntries: Array<{ md5: string; relpath: string }>,
    headEntries: Array<{ md5: string; relpath: string }>,
    addedEntries: Array<{ md5: string; relpath: string }> = [
        { md5: '5'.repeat(32), relpath: 'index.json' },
    ]
): { repo: GitRepo; base: string; tip: string; remote: string } {
    const remote = tempDir('voice-remote-');
    const baseDirHash = writeDvcManifest(remote, baseEntries);
    const headDirHash = writeDvcManifest(remote, headEntries);
    const addedDirHash = writeDvcManifest(remote, addedEntries);
    const repo = makeRepo();
    const base = commit(repo, {
        '.dvc/config': dvcConfig(remote),
        'packages/infra-cloudflare/r2-delivery.config.json':
            '{"hostname":"assets.aquila.cwchanap.dev"}',
        'packages/assets/voice/day_4012.dvc': voicePointer(baseDirHash),
        'packages/assets/media/day_4012/covers.dvc': 'outs:\n',
    });
    const tip = commit(repo, {
        // A PR must not redirect the trusted manifest lookup through DVC config.
        '.dvc/config': dvcConfig(join(remote, 'pr-controlled')),
        // Nor send the trusted published-key lookup to a host it controls.
        'packages/infra-cloudflare/r2-delivery.config.json':
            '{"hostname":"cdn.pr-controlled.invalid"}',
        'packages/assets/voice/day_4012.dvc': voicePointer(headDirHash),
        'packages/assets/voice/day_4012/index.json': '{}',
        'packages/assets/voice/new_story.dvc': voicePointer(
            addedDirHash,
            'new_story'
        ),
        'packages/assets/voice/new_story/index.json': '{}',
        'packages/assets/media/day_4012/covers/cover.png': 'png',
    });
    return { repo, base, tip, remote };
}

describe('Media Sync hydration', () => {
    const script = () =>
        stepScript(mediaSync, 'Hydrate voice, cover and ending-avatar sources');
    const story = () =>
        pointerTree([
            'packages/assets/voice/day_4012.dvc',
            'packages/assets/voice/train_adventure.dvc',
            'packages/assets/voice/day_4012/index.json',
            'packages/assets/voice/train_adventure/index.json',
            'packages/assets/media/day_4012/covers.dvc',
            'packages/assets/media/day_4012/covers/cover.png',
            'packages/assets/media/day_4012/endings.dvc',
            'packages/assets/media/day_4012/endings/b1a_act4.png',
        ]);
    const env = (
        dvc: ReturnType<typeof fakeDvc>,
        extra: Record<string, string> = {},
        runnerTemp = tempDir('workflow-runner-')
    ): Record<string, string> => ({
        PATH: `${dvc.dir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
        DVC_LOG: dvc.log,
        RUNNER_TEMP: runnerTemp,
        GDRIVE_CREDENTIALS_DATA: '{"type":"service_account"}',
        ...extra,
    });

    it('pulls every tracked voice, cover and ending target', () => {
        const repo = story();
        const dvc = fakeDvc();
        const result = run(script(), repo.root, env(dvc));

        expect(result.status).toBe(0);
        const expected = [
            'packages/assets/media/day_4012/covers.dvc',
            'packages/assets/media/day_4012/endings.dvc',
            'packages/assets/voice/day_4012.dvc',
            'packages/assets/voice/train_adventure.dvc',
        ];
        expect(targetList(dvc.calls(), 'pull')).toEqual(expected);
        expect(targetList(dvc.calls(), 'status --json')).toEqual(expected);
    });

    it('leaves no Drive credential behind after a successful hydration', () => {
        const repo = story();
        const dvc = fakeDvc();
        const runnerTemp = tempDir('workflow-runner-');
        const result = run(script(), repo.root, env(dvc, {}, runnerTemp));

        expect(result.status).toBe(0);
        expect(existsSync(join(runnerTemp, 'gdrive-credentials.json'))).toBe(
            false
        );
        expect(existsSync(join(repo.root, '.dvc/config.local'))).toBe(false);
    });

    it('leaves no Drive credential behind after a failed hydration', () => {
        const repo = story();
        rmSync(join(repo.root, 'packages/assets/voice/day_4012/index.json'));
        const dvc = fakeDvc();
        const runnerTemp = tempDir('workflow-runner-');
        const result = run(script(), repo.root, env(dvc, {}, runnerTemp));

        expect(result.status).not.toBe(0);
        expect(existsSync(join(runnerTemp, 'gdrive-credentials.json'))).toBe(
            false
        );
        expect(existsSync(join(repo.root, '.dvc/config.local'))).toBe(false);
    });

    it('keeps the original failure status when cleanup also fails', () => {
        const repo = story();
        const dvc = fakeDvc();
        const rm = failingRm();
        const result = run(script(), repo.root, {
            ...env(dvc, { DVC_STATUS_EXIT: '7' }),
            PATH: `${rm}:${dvc.dir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
        });

        expect(result.status).toBe(7);
        expect(result.stderr).toContain(
            'Could not remove the Drive credential'
        );
    });

    it('fails a successful step when cleanup fails', () => {
        const repo = story();
        const dvc = fakeDvc();
        const rm = failingRm();
        const result = run(script(), repo.root, {
            ...env(dvc),
            PATH: `${rm}:${dvc.dir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
        });

        expect(result.status).toBe(1);
        expect(result.stderr).toContain(
            'Could not remove the Drive credential'
        );
    });

    it('pulls only voice for a check-only run', () => {
        const repo = story();
        const dvc = fakeDvc();
        const result = run(
            script(),
            repo.root,
            env(dvc, { CHECK_ONLY: 'true' })
        );

        expect(result.status).toBe(0);
        expect(targetList(dvc.calls(), 'pull')).toEqual([
            'packages/assets/voice/day_4012.dvc',
            'packages/assets/voice/train_adventure.dvc',
        ]);
        expect(dvc.calls().join('\n')).not.toContain('covers.dvc');
        expect(dvc.calls().join('\n')).not.toContain('endings.dvc');
    });

    it('accepts a checkout with no endings pointers', () => {
        const repo = pointerTree([
            'packages/assets/voice/day_4012.dvc',
            'packages/assets/voice/day_4012/index.json',
            'packages/assets/media/day_4012/covers.dvc',
            'packages/assets/media/day_4012/covers/cover.png',
        ]);
        const dvc = fakeDvc();
        const result = run(script(), repo.root, env(dvc));

        expect(result.status).toBe(0);
        expect(targetList(dvc.calls(), 'pull')).toEqual([
            'packages/assets/media/day_4012/covers.dvc',
            'packages/assets/voice/day_4012.dvc',
        ]);
    });

    it('fails before uploading when a tracked index is missing', () => {
        const repo = story();
        rmSync(join(repo.root, 'packages/assets/voice/day_4012/index.json'));
        const result = run(script(), repo.root, env(fakeDvc()));

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain(
            'has no packages/assets/voice/day_4012/index.json'
        );
    });

    it('fails when a tracked cover has no cover.png', () => {
        const repo = story();
        rmSync(
            join(repo.root, 'packages/assets/media/day_4012/covers/cover.png')
        );
        const result = run(script(), repo.root, env(fakeDvc()));

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain(
            'has no packages/assets/media/day_4012/covers/cover.png'
        );
    });

    it('fails when a pulled endings folder has no .png', () => {
        const repo = story();
        rmSync(
            join(
                repo.root,
                'packages/assets/media/day_4012/endings/b1a_act4.png'
            )
        );
        const result = run(script(), repo.root, env(fakeDvc()));

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain(
            'has no packages/assets/media/day_4012/endings/*.png'
        );
    });

    it('fails on a non-clean scoped status', () => {
        const repo = story();
        const dvc = fakeDvc();
        const clean = run(
            script(),
            repo.root,
            env(dvc, { DVC_STATUS_JSON: '{} ' })
        );
        const dirty = run(
            script(),
            repo.root,
            env(dvc, { DVC_STATUS_JSON: '{"a":[]}' })
        );

        expect(clean.status).toBe(0);
        expect(dirty.status).not.toBe(0);
        expect(dirty.stderr).toContain('Scoped DVC status is not clean');
    });

    it('fails when the Drive secret is missing', () => {
        const repo = story();
        const dvc = fakeDvc();
        const rest = env(dvc);
        delete rest.GDRIVE_CREDENTIALS_DATA;
        const result = run(script(), repo.root, rest);

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('GDRIVE_CREDENTIALS_DATA is not set');
        expect(dvc.calls()).toEqual([]);
    });

    it('rejects a pull request voice pointer that changes an existing take', () => {
        const takeHash = '1'.repeat(32);
        const indexHash = '3'.repeat(32);
        const { repo, base, tip } = pullRequestVoiceFixture(
            [
                { md5: takeHash, relpath: 'aaa.mp3' },
                { md5: indexHash, relpath: 'index.json' },
            ],
            [
                { md5: '2'.repeat(32), relpath: 'aaa.mp3' },
                { md5: indexHash, relpath: 'index.json' },
            ]
        );
        const dvc = fakeDvc();

        const result = run(
            script(),
            repo.root,
            env(dvc, {
                EVENT_NAME: 'pull_request',
                PR_BASE_SHA: base,
                HEAD_SHA: tip,
            })
        );

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('immutable voice take changed');
        expect(result.stderr).toContain(
            'packages/assets/voice/day_4012/aaa.mp3'
        );
    });

    it('rejects a reintroduced voice take when the published object differs', () => {
        const replacementMd5 = createHash('md5')
            .update('replacement')
            .digest('hex');
        const indexHash = '3'.repeat(32);
        const { repo, base, tip } = pullRequestVoiceFixture(
            [{ md5: indexHash, relpath: 'index.json' }],
            [
                { md5: replacementMd5, relpath: 'aaa.mp3' },
                { md5: indexHash, relpath: 'index.json' },
            ]
        );
        const dvc = fakeDvc();
        const curl = fakeCurl({
            'https://assets.aquila.cwchanap.dev/vn/voice/day_4012/aaa.mp3': {
                status: '200',
                body: 'original',
            },
        });

        const result = run(
            script(),
            repo.root,
            env(dvc, {
                EVENT_NAME: 'pull_request',
                PR_BASE_SHA: base,
                HEAD_SHA: tip,
                PATH: `${dvc.dir}:${curl.dir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
            })
        );

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('immutable voice take changed');
        expect(result.stderr).toContain(
            'packages/assets/voice/day_4012/aaa.mp3'
        );
        expect(curl.calls().join('\n')).toContain(
            'https://assets.aquila.cwchanap.dev/vn/voice/day_4012/aaa.mp3'
        );
    });

    it.each([
        ['identical to the published object', 'original', '200', 'original'],
        ['missing from the published object ledger', 'replacement', '404', ''],
    ])('accepts a voice take %s', (_case, headBody, status, publishedBody) => {
        const headMd5 = createHash('md5').update(headBody).digest('hex');
        const indexHash = '3'.repeat(32);
        const { repo, base, tip } = pullRequestVoiceFixture(
            [{ md5: indexHash, relpath: 'index.json' }],
            [
                { md5: headMd5, relpath: 'aaa.mp3' },
                { md5: indexHash, relpath: 'index.json' },
            ]
        );
        const dvc = fakeDvc();
        const url =
            'https://assets.aquila.cwchanap.dev/vn/voice/day_4012/aaa.mp3';
        const curl = fakeCurl({
            [url]: { status, body: publishedBody },
        });

        const result = run(
            script(),
            repo.root,
            env(dvc, {
                EVENT_NAME: 'pull_request',
                PR_BASE_SHA: base,
                HEAD_SHA: tip,
                PATH: `${dvc.dir}:${curl.dir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
            })
        );

        expect(result.status).toBe(0);
        expect(result.stdout).toContain('Immutable voice-take check passed');
        expect(curl.calls()).toHaveLength(1);
    });

    it('rejects an added voice pointer when the published object differs', () => {
        const replacementMd5 = createHash('md5')
            .update('replacement')
            .digest('hex');
        const indexHash = '3'.repeat(32);
        const { repo, base, tip } = pullRequestVoiceFixture(
            [{ md5: indexHash, relpath: 'index.json' }],
            [{ md5: indexHash, relpath: 'index.json' }],
            [
                { md5: replacementMd5, relpath: 'aaa.mp3' },
                { md5: indexHash, relpath: 'index.json' },
            ]
        );
        const dvc = fakeDvc();
        const curl = fakeCurl({
            'https://assets.aquila.cwchanap.dev/vn/voice/new_story/aaa.mp3': {
                status: '200',
                body: 'original',
            },
        });

        const result = run(
            script(),
            repo.root,
            env(dvc, {
                EVENT_NAME: 'pull_request',
                PR_BASE_SHA: base,
                HEAD_SHA: tip,
                PATH: `${dvc.dir}:${curl.dir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
            })
        );

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('immutable voice take changed');
        expect(result.stderr).toContain(
            'packages/assets/voice/new_story/aaa.mp3'
        );
    });

    it('accepts an added voice pointer when its takes are unpublished', () => {
        const replacementMd5 = createHash('md5')
            .update('replacement')
            .digest('hex');
        const indexHash = '3'.repeat(32);
        const { repo, base, tip } = pullRequestVoiceFixture(
            [{ md5: indexHash, relpath: 'index.json' }],
            [{ md5: indexHash, relpath: 'index.json' }],
            [
                { md5: replacementMd5, relpath: 'aaa.mp3' },
                { md5: indexHash, relpath: 'index.json' },
            ]
        );
        const dvc = fakeDvc();
        const url =
            'https://assets.aquila.cwchanap.dev/vn/voice/new_story/aaa.mp3';
        const curl = fakeCurl({
            [url]: { status: '404' },
        });

        const result = run(
            script(),
            repo.root,
            env(dvc, {
                EVENT_NAME: 'pull_request',
                PR_BASE_SHA: base,
                HEAD_SHA: tip,
                PATH: `${dvc.dir}:${curl.dir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
            })
        );

        expect(result.status).toBe(0);
        expect(result.stdout).toContain('Immutable voice-take check passed');
        expect(curl.calls()).toHaveLength(1);
    });

    it('allows a pull request voice pointer that changes only the index', () => {
        const takeHash = '1'.repeat(32);
        const { repo, base, tip } = pullRequestVoiceFixture(
            [
                { md5: takeHash, relpath: 'aaa.mp3' },
                { md5: '3'.repeat(32), relpath: 'index.json' },
            ],
            [
                { md5: takeHash, relpath: 'aaa.mp3' },
                { md5: '4'.repeat(32), relpath: 'index.json' },
            ]
        );
        const dvc = fakeDvc();
        const curl = fakeCurl({});

        const result = run(
            script(),
            repo.root,
            env(dvc, {
                EVENT_NAME: 'pull_request',
                PR_BASE_SHA: base,
                HEAD_SHA: tip,
                PATH: `${dvc.dir}:${curl.dir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
            })
        );

        expect(result.status).toBe(0);
        expect(result.stdout).toContain('Immutable voice-take check passed');
        expect(curl.calls()).toEqual([]);
    });

    it('fails when a tracked kind has no pointer left', () => {
        const noVoice = pointerTree([
            'packages/assets/media/day_4012/covers.dvc',
            'packages/assets/media/day_4012/covers/cover.png',
        ]);
        const noCovers = pointerTree([
            'packages/assets/voice/day_4012.dvc',
            'packages/assets/voice/day_4012/index.json',
        ]);

        const voiceResult = run(script(), noVoice.root, env(fakeDvc()));
        const coverResult = run(script(), noCovers.root, env(fakeDvc()));

        expect(voiceResult.status).not.toBe(0);
        expect(voiceResult.stderr).toContain('No tracked voice pointers');
        expect(coverResult.status).not.toBe(0);
        expect(coverResult.stderr).toContain('No tracked cover pointers');
    });

    it('checks indexes after hydration and before the upload', () => {
        const text = readFileSync(mediaSync, 'utf8');
        const hydrate = text.indexOf(
            'Hydrate voice, cover and ending-avatar sources'
        );
        const check = text.indexOf('Check voice indexes match the stories');
        const validate = text.indexOf(
            'Validate covers, ending avatars and voice'
        );
        const upload = text.indexOf(
            'Upload covers, ending avatars and voice to R2'
        );

        expect(hydrate).toBeGreaterThan(-1);
        expect(check).toBeGreaterThan(hydrate);
        expect(validate).toBeGreaterThan(check);
        expect(upload).toBeGreaterThan(validate);
        const validateBlock = stepBlock(
            mediaSync,
            'Validate covers, ending avatars and voice'
        );
        expect(validateBlock).toContain(
            "if: steps.mode.outputs.validate_only == 'true' && steps.mode.outputs.check_only != 'true'"
        );
        expect(validateBlock).toContain(
            'run: bun --filter @aquila/infra-cloudflare media:sync --validate-only'
        );
        expect(validateBlock).not.toContain('R2_RELEASE');
        const uploadBlock = stepBlock(
            mediaSync,
            'Upload covers, ending avatars and voice to R2'
        );
        expect(uploadBlock).toContain(
            "if: steps.mode.outputs.validate_only != 'true' && steps.mode.outputs.check_only != 'true'"
        );
        expect(uploadBlock).toContain('R2_RELEASE_ACCESS_KEY_ID');
        expect(uploadBlock).toContain('R2_RELEASE_SECRET_ACCESS_KEY');
    });

    it('keeps the R2 release credentials out of pull-request validation', () => {
        const text = readFileSync(mediaSync, 'utf8');
        expect(text.match(/R2_RELEASE_ACCESS_KEY_ID:/g)).toHaveLength(1);
        expect(text.match(/R2_RELEASE_SECRET_ACCESS_KEY:/g)).toHaveLength(1);
        expect(
            stepBlock(
                mediaSync,
                'Upload covers, ending avatars and voice to R2'
            )
        ).toContain(
            "if: steps.mode.outputs.validate_only != 'true' && steps.mode.outputs.check_only != 'true'"
        );
    });
});

describe('publication guards', () => {
    it('never publishes on a forced push', () => {
        expect(readFileSync(visualRelease, 'utf8')).toContain(
            "if: github.event_name != 'push' || github.event.forced != true"
        );
        const media = readFileSync(mediaSync, 'utf8');
        expect(media).toContain(
            "github.event_name != 'push' || github.event.forced != true"
        );
        expect(media).toContain("github.event_name != 'pull_request'");
    });

    it('queues validation runs and keeps the token out of the checkout config', () => {
        const media = readFileSync(mediaSync, 'utf8');
        // The mode is selected after checkout, so a newer push must not evict
        // a queued run before it reads its diff.
        expect(media).toContain('queue: max');
        // Measured cold path: 8m34s pull plus install, voice:check, HEAD calls.
        expect(media).toContain('timeout-minutes: 30');
        expect(stepBlock(mediaSync, 'Checkout repository')).toContain(
            'persist-credentials: false'
        );
        expect(stepBlock(mediaSync, 'Checkout repository')).not.toContain(
            'persist-credentials: true'
        );
        expect(stepScript(mediaSync, 'Choose the sync mode')).toContain(
            'http.extraheader'
        );
        // The voice immutability check reads the base revision's tiny .dvc
        // pointer blobs, so the mode fetch cannot use a blob-less partial clone.
        expect(stepScript(mediaSync, 'Choose the sync mode')).not.toContain(
            '--filter=blob:none'
        );
    });

    it('runs read-only Media Sync runs outside the production write group', () => {
        const media = readFileSync(mediaSync, 'utf8');
        // PR validations are per-PR and manual dry runs are separate, so a
        // queued cold pull can never delay a production main sync.
        expect(media).toContain(
            "group: media-sync-${{ github.event_name == 'pull_request' && format('pr-{0}', github.event.pull_request.number) || github.event_name == 'workflow_dispatch' && github.event.inputs.dry_run == 'true' && 'dry-run' || 'write' }}"
        );
    });

    it('runs a Visual Release plan outside the publish concurrency group', () => {
        const visual = readFileSync(visualRelease, 'utf8');
        // A writer keeps the story/kind group; a plan is validation and must
        // never be evicted by a queued publish.
        expect(visual).toContain(
            "group: visual-release-${{ matrix.release.story }}-${{ matrix.release.media }}-${{ inputs.action == 'plan' && 'plan' || 'write' }}"
        );
    });

    it('triggers on DVC pointers and excludes reference art in both places', () => {
        const visual = readFileSync(visualRelease, 'utf8');
        expect(visual).toContain(
            "- 'packages/assets/media/*/backgrounds/*.dvc'"
        );
        expect(visual).toContain(
            "- 'packages/assets/media/*/backgrounds/**/*.dvc'"
        );
        expect(visual).toContain(
            "- 'packages/assets/media/*/characters/**/*.dvc'"
        );
        expect(visual).toContain("- 'packages/assets/media/*/sfx/**/*.dvc'");
        expect(visual).toContain("- 'packages/assets/media/*/bgm/**/*.dvc'");
        expect(visual).toContain(
            "'!packages/assets/media/*/backgrounds/_reference.dvc'"
        );
        expect(visual).toContain(
            "grep_or_none -Ev '/backgrounds/_reference(\\.dvc|/|$)'"
        );
        const media = readFileSync(mediaSync, 'utf8');
        expect(media).toContain("- 'packages/assets/voice/**'");
        expect(media).toContain("- 'packages/assets/media/*/covers.dvc'");
        expect(
            media.match(/^ {6}- 'packages\/assets\/media\/\*\/endings\.dvc'$/gm)
        ).toHaveLength(2);
        expect(
            media.match(
                /^ {6}- 'packages\/assets\/media\/\*\/endings\/\*\*'$/gm
            )
        ).toHaveLength(2);
        expect(media).toContain("- 'packages/stories/raw/**'");
        expect(media).toContain("- 'packages/stories/src/stories/**'");
    });
});

describe.skipIf(!hasDvc)('scoped DVC status with real DVC', () => {
    it('ignores unrelated unpulled targets', () => {
        const repo = makeRepo();
        const dvc = (...args: string[]) => {
            const result = spawnSync('dvc', args, {
                cwd: repo.root,
                encoding: 'utf8',
            });
            if (result.status !== 0) {
                throw new Error(
                    `dvc ${args.join(' ')} failed: ${result.stderr || result.stdout}`
                );
            }
        };
        dvc('init', '-q');
        // Pin the cache so a contributor's global cache.dir cannot change the
        // "unrelated unpulled target" result.
        dvc('cache', 'dir', join(repo.root, '.dvc', 'cache'), '--local');
        for (const kind of ['alpha', 'beta']) {
            const dir = join(repo.root, 'media', kind);
            mkdirSync(dir, { recursive: true });
            writeFileSync(join(dir, 'a.png'), kind);
            dvc('add', '-q', `media/${kind}`);
        }
        // beta is hydrated; alpha's pointer has no checked-out directory.
        rmSync(join(repo.root, 'media', 'alpha'), { recursive: true });

        const scoped = spawnSync(
            'dvc',
            ['status', '--json', '--', 'media/beta.dvc'],
            { cwd: repo.root, encoding: 'utf8' }
        );
        const whole = spawnSync(
            'dvc',
            ['status', '--json', '--', 'media/alpha.dvc', 'media/beta.dvc'],
            { cwd: repo.root, encoding: 'utf8' }
        );

        expect(scoped.status).toBe(0);
        expect(scoped.stdout.replace(/\s/g, '')).toBe('{}');
        expect(whole.status).toBe(0);
        expect(whole.stdout.replace(/\s/g, '')).not.toBe('{}');
    }, 60_000);
});
