import { spawnSync } from 'node:child_process';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const hookPath = fileURLToPath(
    new URL('../../../../.husky/pre-push', import.meta.url)
);
const zero = '0'.repeat(40);
const dirs: string[] = [];

afterEach(() => {
    for (const dir of dirs.splice(0))
        rmSync(dir, { recursive: true, force: true });
});

type Repo = {
    root: string;
    bin: string;
    log: string;
    dvc: string;
};

function git(root: string, ...args: string[]): string {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    if (result.status !== 0) {
        throw new Error(
            `git ${args.join(' ')} failed: ${result.stderr || result.stdout}`
        );
    }
    return result.stdout.trim();
}

function makeRepo(withFakeDvc = true): Repo {
    const root = mkdtempSync(join(tmpdir(), 'pre-push-repo-'));
    const bin = mkdtempSync(join(tmpdir(), 'pre-push-bin-'));
    dirs.push(root, bin);
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'user.email', 'test@example.com');
    git(root, 'config', 'user.name', 'Test');
    const log = join(bin, 'dvc.log');
    const dvc = join(bin, 'dvc');
    if (withFakeDvc) {
        writeFileSync(
            dvc,
            [
                '#!/bin/sh',
                'printf "%s\\n" "$*" >> "$DVC_LOG"',
                'if [ "$1" = "push" ]; then : > "$DVC_PUSHED_FILE"; fi',
                'if [ "$1" = "push" ] && [ "${DVC_PUSH_FAIL:-0}" = "1" ]; then exit 1; fi',
                'if [ "$1" = "push" ] && [ -n "${DVC_MUTATE_FILE:-}" ]; then printf "outs: concurrent\n" > "$DVC_MUTATE_FILE"; fi',
                'if [ "$1" = "status" ]; then',
                '  if [ "${DVC_STATUS_FAIL:-0}" = "1" ]; then printf "fake status failure\\n" >&2; exit 1; fi',
                '  status_json="${DVC_STATUS_JSON-}"',
                '  if [ -z "$status_json" ]; then status_json="{}"; fi',
                '  printf "%s" "$status_json"',
                'fi',
                'if [ "$1" = "data" ] && [ "$2" = "status" ]; then',
                '  if [ "${DVC_DATA_STATUS_FAIL:-0}" = "1" ]; then printf "fake data status failure\\n" >&2; exit 1; fi',
                '  if [ -f "$DVC_PUSHED_FILE" ]; then',
                '    data_json="${DVC_DATA_STATUS_FINAL_JSON:-{}}"',
                '  else',
                '    data_json="${DVC_DATA_STATUS_INITIAL_JSON:-{\\"not_in_remote\\":[\\"missing\\"]}}"',
                '  fi',
                '  printf "%s" "$data_json"',
                'fi',
                'exit 0',
                '',
            ].join('\n'),
            { mode: 0o755 }
        );
    }
    return { root, bin, log, dvc };
}

function commit(
    repo: Repo,
    files: Record<string, string | null>,
    message = 'change'
): string {
    for (const [path, content] of Object.entries(files)) {
        const target = join(repo.root, path);
        if (content === null) {
            spawnSync('git', ['rm', '-q', '--', path], { cwd: repo.root });
            continue;
        }
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, content);
    }
    git(repo.root, 'add', '-A');
    git(repo.root, 'commit', '-qm', message);
    return git(repo.root, 'rev-parse', 'HEAD');
}

function isolatedPathWithoutDvc(repo: Repo): string {
    for (const tool of [
        'sh',
        'git',
        'mktemp',
        'rm',
        'sort',
        'wc',
        'tr',
        'cat',
    ]) {
        for (const dir of ['/usr/bin', '/bin']) {
            const source = join(dir, tool);
            if (!existsSync(source)) continue;
            const target = join(repo.bin, tool);
            if (!existsSync(target)) symlinkSync(source, target);
            break;
        }
    }
    return repo.bin;
}

function runHook(
    repo: Repo,
    updates: string[],
    env: Record<string, string> = {},
    path = `${repo.bin}:/usr/bin:/bin`,
    remote = 'origin'
) {
    // Husky runs user hooks with `sh -e`; Git adds the destination remote and
    // URL as arguments.
    return spawnSync(
        'sh',
        ['-e', hookPath, remote, 'https://example.invalid/repo.git'],
        {
            cwd: repo.root,
            encoding: 'utf8',
            input: `${updates.join('\n')}\n`,
            env: {
                ...process.env,
                PATH: path,
                DVC_LOG: repo.log,
                DVC_PUSHED_FILE: `${repo.log}.pushed`,
                ...env,
            },
        }
    );
}

function dvcCalls(repo: Repo): string[] {
    return existsSync(repo.log)
        ? readFileSync(repo.log, 'utf8').trim().split('\n').filter(Boolean)
        : [];
}

function pushLine(localRef: string, localSha: string, remoteSha: string) {
    return `${localRef} ${localSha} ${localRef} ${remoteSha}`;
}

describe('pre-push DVC guard', () => {
    it('does nothing for a code-only push or a ref deletion', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, { 'src/app.ts': 'tip' });

        const result = runHook(repo, [
            pushLine('refs/heads/feature', tip, zero),
            `refs/heads/gone ${zero} refs/heads/gone ${base}`,
        ]);

        expect(result.status).toBe(0);
        expect(dvcCalls(repo)).toEqual([]);
    });

    it('allows a deletion-only push from an unborn checkout', () => {
        const repo = makeRepo(false);

        const result = runHook(
            repo,
            [`refs/heads/gone ${zero} refs/heads/gone ${'1'.repeat(40)}`],
            {},
            isolatedPathWithoutDvc(repo)
        );

        expect(result.status).toBe(0);
        expect(dvcCalls(repo)).toEqual([]);
    });

    it('peels an annotated tag before comparing its tip with HEAD', () => {
        const repo = makeRepo();
        commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, { 'media/story/backgrounds.dvc': 'outs:\n' });
        git(repo.root, 'tag', '-a', '-m', 'asset revision', 'v1');
        const tag = git(repo.root, 'rev-parse', 'v1');
        expect(tag).not.toBe(tip);

        const result = runHook(repo, [pushLine('refs/tags/v1', tag, zero)]);

        expect(result.status).toBe(0);
        expect(dvcCalls(repo)).toContain(
            'push -j 4 -- media/story/backgrounds.dvc'
        );
    });

    it('pushes the changed pointer for a new ref', () => {
        const repo = makeRepo();
        const bare = mkdtempSync(join(tmpdir(), 'pre-push-bare-'));
        dirs.push(bare);
        git(bare, 'init', '-q', '--bare');
        commit(repo, { 'src/app.ts': 'base' });
        git(repo.root, 'remote', 'add', 'origin', bare);
        git(repo.root, 'push', '-q', 'origin', 'main');
        git(repo.root, 'fetch', '-q', 'origin');
        const tip = commit(repo, { 'media/story/backgrounds.dvc': 'outs:\n' });

        const result = runHook(repo, [
            pushLine('refs/heads/feature', tip, zero),
        ]);

        expect(result.status).toBe(0);
        expect(dvcCalls(repo)).toEqual([
            'data status --not-in-remote --json --granular -- media/story/backgrounds',
            'status --json -- media/story/backgrounds.dvc',
            'push -j 4 -- media/story/backgrounds.dvc',
            'data status --not-in-remote --json --granular -- media/story/backgrounds',
        ]);
    });

    it('does not require the local cache when the remote already has the revision', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, { 'media/story/backgrounds.dvc': 'outs:\n' });

        const result = runHook(
            repo,
            [pushLine('refs/heads/feature', tip, base)],
            {
                DVC_DATA_STATUS_INITIAL_JSON:
                    '{"not_in_cache":["media/story/backgrounds/"]}',
            }
        );

        expect(result.status).toBe(0);
        expect(dvcCalls(repo)).toEqual([
            'data status --not-in-remote --json --granular -- media/story/backgrounds',
        ]);
    });

    it('detects a pointer revision created only by a merge commit', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        git(repo.root, 'checkout', '-q', '-b', 'one');
        commit(repo, { 'src/one.ts': 'one' });
        git(repo.root, 'checkout', '-q', '-b', 'two', base);
        commit(repo, { 'src/two.ts': 'two' });
        git(repo.root, 'checkout', '-q', 'one');
        git(repo.root, 'merge', '--no-ff', '--no-commit', 'two');
        mkdirSync(join(repo.root, 'media/story'), { recursive: true });
        writeFileSync(
            join(repo.root, 'media/story/backgrounds.dvc'),
            'outs:\n'
        );
        git(repo.root, 'add', '-A');
        git(repo.root, 'commit', '-qm', 'merge');
        const tip = git(repo.root, 'rev-parse', 'HEAD');

        const result = runHook(repo, [
            pushLine('refs/heads/feature', tip, base),
        ]);

        expect(result.status).toBe(0);
        expect(dvcCalls(repo)).toContain(
            'push -j 4 -- media/story/backgrounds.dvc'
        );
    });

    it('treats a merge that inherits the destination pointer as code-only', () => {
        const repo = makeRepo();
        const base = commit(repo, {
            'media/story/backgrounds.dvc': 'outs: one\n',
        });
        git(repo.root, 'checkout', '-q', '-b', 'destination');
        const destination = commit(repo, {
            'media/story/backgrounds.dvc': 'outs: two\n',
        });
        git(repo.root, 'checkout', '-q', '-b', 'feature', base);
        commit(repo, { 'src/feature.ts': 'feature' });
        git(
            repo.root,
            'merge',
            '--no-ff',
            '-m',
            'merge destination',
            'destination'
        );
        const mergeTip = git(repo.root, 'rev-parse', 'HEAD');
        // Push from a different checkout tip: the merge keeps the
        // destination's pointer, so this is a code-only push.
        git(repo.root, 'checkout', '-q', 'destination');

        const result = runHook(repo, [
            pushLine('refs/heads/feature', mergeTip, destination),
        ]);

        expect(result.status).toBe(0);
        expect(dvcCalls(repo)).toEqual([]);
    });

    it('accepts a multi-merge chain that inherits destination pointer history', () => {
        const repo = makeRepo();
        const x = commit(repo, {
            'media/story/backgrounds.dvc': 'outs: x\n',
        });
        const a = commit(repo, {
            'media/story/backgrounds.dvc': 'outs: a\n',
        });
        const destination = commit(repo, {
            'media/story/backgrounds.dvc': 'outs: b\n',
        });

        git(repo.root, 'checkout', '-q', '-b', 'feature', a);
        commit(repo, { 'src/feature.ts': 'feature' });
        git(repo.root, 'checkout', '-q', '-b', 'code', x);
        commit(repo, { 'src/code.ts': 'code' });
        git(repo.root, 'checkout', '-q', 'feature');
        git(repo.root, 'merge', '--no-ff', '-m', 'merge code', 'code');
        git(repo.root, 'merge', '--no-ff', '-m', 'merge destination', 'main');
        const tip = git(repo.root, 'rev-parse', 'HEAD');

        const result = runHook(repo, [
            pushLine('refs/heads/feature', tip, destination),
        ]);

        expect(result.status).toBe(0);
        expect(dvcCalls(repo)).toEqual([]);
    });

    it('scopes new-ref exclusions to the destination remote', () => {
        const repo = makeRepo();
        const origin = mkdtempSync(join(tmpdir(), 'pre-push-origin-'));
        const other = mkdtempSync(join(tmpdir(), 'pre-push-other-'));
        dirs.push(origin, other);
        git(origin, 'init', '-q', '--bare');
        git(other, 'init', '-q', '--bare');
        commit(repo, { 'src/app.ts': 'base' });
        git(repo.root, 'remote', 'add', 'origin', origin);
        git(repo.root, 'push', '-q', 'origin', 'main');
        git(repo.root, 'fetch', '-q', 'origin');

        git(repo.root, 'checkout', '-q', '-b', 'leaked');
        const tip = commit(repo, { 'media/story/backgrounds.dvc': 'outs:\n' });
        git(repo.root, 'remote', 'add', 'other', other);
        git(repo.root, 'push', '-q', 'other', 'leaked');
        git(repo.root, 'fetch', '-q', 'other');
        git(repo.root, 'checkout', '-q', '-B', 'feature', tip);

        // Every remote already reaches the tip, so an all-remotes exclusion
        // would skip the pointer; only origin's refs may be excluded.
        expect(git(repo.root, 'rev-list', tip, '--not', '--remotes')).toBe('');
        const result = runHook(
            repo,
            [pushLine('refs/heads/feature', tip, zero)],
            {},
            `${repo.bin}:/usr/bin:/bin`,
            'origin'
        );

        expect(result.status).toBe(0);
        expect(dvcCalls(repo)).toContain(
            'push -j 4 -- media/story/backgrounds.dvc'
        );
    });

    it('uses all known remote refs when the destination was never fetched', () => {
        const repo = makeRepo(false);
        const origin = mkdtempSync(join(tmpdir(), 'pre-push-origin-'));
        dirs.push(origin);
        git(origin, 'init', '-q', '--bare');
        git(repo.root, 'remote', 'add', 'origin', origin);
        commit(repo, { 'media/story/backgrounds.dvc': 'outs: old\n' });
        commit(repo, { 'media/story/backgrounds.dvc': 'outs: middle\n' });
        const tip = commit(repo, {
            'media/story/backgrounds.dvc': 'outs: tip\n',
        });
        git(repo.root, 'push', '-q', 'origin', 'main');
        git(repo.root, 'fetch', '-q', 'origin');

        const result = runHook(
            repo,
            [pushLine('refs/heads/feature', tip, zero)],
            {},
            '/usr/bin:/bin',
            'upstream'
        );

        expect(result.status).toBe(0);
        expect(dvcCalls(repo)).toEqual([]);
    });

    it('treats a rebase onto a destination pointer revision as code-only', () => {
        const repo = makeRepo(false);
        const bare = mkdtempSync(join(tmpdir(), 'pre-push-bare-'));
        dirs.push(bare);
        git(bare, 'init', '-q', '--bare');
        git(repo.root, 'remote', 'add', 'origin', bare);
        commit(repo, { 'src/app.ts': 'base' });
        git(repo.root, 'push', '-q', 'origin', 'main');
        git(repo.root, 'fetch', '-q', 'origin');
        git(repo.root, 'checkout', '-q', '-b', 'feature');
        commit(repo, { 'src/feature.ts': 'feature' });
        const oldFeature = git(repo.root, 'rev-parse', 'HEAD');
        git(repo.root, 'checkout', '-q', 'main');
        commit(repo, { 'media/story/backgrounds.dvc': 'outs: one\n' });
        git(repo.root, 'push', '-q', 'origin', 'main');
        git(repo.root, 'fetch', '-q', 'origin');
        git(repo.root, 'checkout', '-q', 'feature');
        git(repo.root, 'rebase', '-q', 'main');
        const tip = git(repo.root, 'rev-parse', 'HEAD');

        // Code-only: main's pointer revision is already on the destination and
        // must not require DVC from this checkout.
        const result = runHook(
            repo,
            [pushLine('refs/heads/feature', tip, oldFeature)],
            {},
            '/usr/bin:/bin'
        );

        expect(result.status).toBe(0);
        expect(dvcCalls(repo)).toEqual([]);
    });

    it('treats a rebase onto two destination pointer revisions as code-only', () => {
        const repo = makeRepo(false);
        const bare = mkdtempSync(join(tmpdir(), 'pre-push-bare-'));
        dirs.push(bare);
        git(bare, 'init', '-q', '--bare');
        git(repo.root, 'remote', 'add', 'origin', bare);
        commit(repo, { 'src/app.ts': 'base' });
        git(repo.root, 'push', '-q', 'origin', 'main');
        git(repo.root, 'fetch', '-q', 'origin');
        git(repo.root, 'checkout', '-q', '-b', 'feature');
        commit(repo, { 'src/feature.ts': 'feature' });
        const oldFeature = git(repo.root, 'rev-parse', 'HEAD');
        git(repo.root, 'checkout', '-q', 'main');
        commit(repo, { 'media/story/backgrounds.dvc': 'outs: one\n' });
        git(repo.root, 'push', '-q', 'origin', 'main');
        commit(repo, { 'media/story/backgrounds.dvc': 'outs: two\n' });
        git(repo.root, 'push', '-q', 'origin', 'main');
        git(repo.root, 'fetch', '-q', 'origin');
        git(repo.root, 'checkout', '-q', 'feature');
        git(repo.root, 'rebase', '-q', 'main');
        const tip = git(repo.root, 'rev-parse', 'HEAD');

        const result = runHook(
            repo,
            [pushLine('refs/heads/feature', tip, oldFeature)],
            {},
            '/usr/bin:/bin'
        );

        expect(result.status).toBe(0);
        expect(dvcCalls(repo)).toEqual([]);
    });

    it('rejects a merge-created pointer revision later superseded', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        git(repo.root, 'checkout', '-q', '-b', 'one');
        commit(repo, { 'src/one.ts': 'one' });
        git(repo.root, 'checkout', '-q', '-b', 'two', base);
        commit(repo, { 'src/two.ts': 'two' });
        git(repo.root, 'checkout', '-q', 'one');
        git(repo.root, 'merge', '--no-ff', '--no-commit', 'two');
        mkdirSync(join(repo.root, 'media/story'), { recursive: true });
        writeFileSync(
            join(repo.root, 'media/story/backgrounds.dvc'),
            'outs: merge\n'
        );
        git(repo.root, 'add', '-A');
        git(repo.root, 'commit', '-qm', 'merge');
        const tip = commit(
            repo,
            { 'media/story/backgrounds.dvc': 'outs: superseded\n' },
            'supersede'
        );

        // The merge created a value no parent had; a later commit replacing
        // it still leaves an unpublished intermediate revision.
        const result = runHook(repo, [
            pushLine('refs/heads/feature', tip, base),
        ]);

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('media/story/backgrounds.dvc');
        expect(result.stderr).toContain('differs from the pushed tip');
        expect(dvcCalls(repo)).toEqual([]);
    });

    it('passes a non-ASCII .dvc path to DVC unchanged', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, {
            'media/story/第一幕/branch_1a.dvc': 'outs:\n',
        });

        const result = runHook(repo, [
            pushLine('refs/heads/feature', tip, base),
        ]);

        expect(result.status).toBe(0);
        expect(dvcCalls(repo)).toContain(
            'push -j 4 -- media/story/第一幕/branch_1a.dvc'
        );
    });

    it('passes a glob-like .dvc path to DVC literally', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'media/story/take1.dvc': 'outs: old\n' });
        const tip = commit(repo, {
            'media/story/take[1].dvc': 'outs: new\n',
        });

        const result = runHook(repo, [
            pushLine('refs/heads/feature', tip, base),
        ]);

        expect(result.status).toBe(0);
        expect(dvcCalls(repo)).toContain(
            'push -j 4 -- media/story/take[1].dvc'
        );
    });

    it('rejects a .dvc path with control characters instead of skipping it', () => {
        const repo = makeRepo(false);
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, {
            'media/story/line\nbreak.dvc': 'outs:\n',
        });

        const result = runHook(
            repo,
            [pushLine('refs/heads/feature', tip, base)],
            {},
            '/usr/bin:/bin'
        );

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('contains control characters');
    });

    it('handles multiple refs with one targeted push', () => {
        const repo = makeRepo();
        commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, { 'media/story/backgrounds.dvc': 'outs:\n' });

        const result = runHook(repo, [
            pushLine('refs/heads/one', tip, zero),
            pushLine('refs/heads/two', tip, zero),
        ]);

        expect(result.status).toBe(0);
        expect(dvcCalls(repo).filter(call => call.startsWith('push '))).toEqual(
            ['push -j 4 -- media/story/backgrounds.dvc']
        );
    });

    it('needs no upload for a final pointer deletion', () => {
        const repo = makeRepo();
        commit(repo, { 'src/app.ts': 'base' });
        const base = commit(repo, { 'media/story/backgrounds.dvc': 'outs:\n' });
        const tip = commit(repo, { 'media/story/backgrounds.dvc': null });

        const result = runHook(repo, [
            pushLine('refs/heads/feature', tip, base),
        ]);

        expect(result.status).toBe(0);
        expect(dvcCalls(repo)).toEqual([]);
    });

    it('accepts a pointer that survives several commits unchanged', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        commit(repo, { 'media/story/backgrounds.dvc': 'outs:\n' });
        const tip = commit(repo, { 'src/app.ts': 'more' });

        const result = runHook(repo, [
            pushLine('refs/heads/feature', tip, base),
        ]);

        expect(result.status).toBe(0);
        expect(dvcCalls(repo)).toContain(
            'push -j 4 -- media/story/backgrounds.dvc'
        );
    });

    it('rejects a distinct intermediate pointer revision', () => {
        const repo = makeRepo();
        const base = commit(repo, {
            'media/story/backgrounds.dvc': 'outs: old\n',
        });
        commit(repo, { 'media/story/backgrounds.dvc': 'outs: middle\n' });
        const tip = commit(repo, {
            'media/story/backgrounds.dvc': 'outs: tip\n',
        });

        const result = runHook(repo, [
            pushLine('refs/heads/feature', tip, base),
        ]);

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('media/story/backgrounds.dvc');
        expect(result.stderr).toContain('differs from the pushed tip');
        expect(dvcCalls(repo)).toEqual([]);
    });

    it('rejects a pointer added and then reverted', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        commit(repo, { 'media/story/backgrounds.dvc': 'outs:\n' });
        const tip = commit(repo, { 'media/story/backgrounds.dvc': null });

        const result = runHook(repo, [
            pushLine('refs/heads/feature', tip, base),
        ]);

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('differs from the pushed tip');
        expect(dvcCalls(repo)).toEqual([]);
    });

    it('refuses a pointer-bearing ref that is not the checked-out HEAD', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const pointerTip = commit(repo, {
            'media/story/backgrounds.dvc': 'outs:\n',
        });
        commit(repo, { 'src/app.ts': 'new head' });

        const result = runHook(repo, [
            pushLine('refs/heads/feature', pointerTip, base),
        ]);

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('not the checked-out HEAD');
        expect(dvcCalls(repo)).toEqual([]);
    });

    it('refuses a dirty worktree pointer', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, { 'media/story/backgrounds.dvc': 'outs:\n' });
        writeFileSync(
            join(repo.root, 'media/story/backgrounds.dvc'),
            'outs: locally edited\n'
        );

        const result = runHook(repo, [
            pushLine('refs/heads/feature', tip, base),
        ]);

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('worktree pointer metadata');
        expect(dvcCalls(repo)).toEqual([]);
    });

    it('refuses an assume-unchanged pointer whose content differs', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, { 'media/story/backgrounds.dvc': 'outs:\n' });
        const path = 'media/story/backgrounds.dvc';
        git(repo.root, 'update-index', '--assume-unchanged', path);
        writeFileSync(join(repo.root, path), 'outs: locally edited\n');
        expect(git(repo.root, 'status', '--porcelain', '--', path)).toBe('');

        const result = runHook(repo, [
            pushLine('refs/heads/feature', tip, base),
        ]);

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('worktree pointer metadata');
        expect(dvcCalls(repo)).toEqual([]);
    });

    it('fails without DVC on a pointer push', () => {
        const repo = makeRepo(false);
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, { 'media/story/backgrounds.dvc': 'outs:\n' });

        const result = runHook(
            repo,
            [pushLine('refs/heads/feature', tip, base)],
            {},
            isolatedPathWithoutDvc(repo)
        );

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('DVC is required');
    });

    it('surfaces the DVC error when the remote cannot be inspected', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, { 'media/story/backgrounds.dvc': 'outs:\n' });

        const result = runHook(
            repo,
            [pushLine('refs/heads/feature', tip, base)],
            { DVC_DATA_STATUS_FAIL: '1' }
        );

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('cannot inspect the DVC remote');
        expect(result.stderr).toContain('fake data status failure');
    });

    it('fails when the upload fails', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, { 'media/story/backgrounds.dvc': 'outs:\n' });

        const result = runHook(
            repo,
            [pushLine('refs/heads/feature', tip, base)],
            { DVC_PUSH_FAIL: '1' }
        );

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('dvc push failed');
    });

    it('fails when the remote cannot verify the pushed pointer', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, { 'media/story/backgrounds.dvc': 'outs:\n' });

        const result = runHook(
            repo,
            [pushLine('refs/heads/feature', tip, base)],
            {
                DVC_DATA_STATUS_FINAL_JSON:
                    '{"not_in_remote":["media/story/backgrounds/"]}',
            }
        );

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('missing objects');
    });

    it('fails when a pointer changes during the upload', () => {
        const repo = makeRepo();
        const base = commit(repo, { 'src/app.ts': 'base' });
        const tip = commit(repo, { 'media/story/backgrounds.dvc': 'outs:\n' });

        const result = runHook(
            repo,
            [pushLine('refs/heads/feature', tip, base)],
            { DVC_MUTATE_FILE: 'media/story/backgrounds.dvc' }
        );

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain(
            'changed while its revision was uploading'
        );
        expect(dvcCalls(repo)).toContain(
            'push -j 4 -- media/story/backgrounds.dvc'
        );
    });
});

const hasDvc =
    spawnSync('dvc', ['--version'], { encoding: 'utf8' }).status === 0;

describe.skipIf(!hasDvc)('pre-push DVC guard with real DVC', () => {
    it('fails when the local cache cannot supply the pushed revision', () => {
        const repo = makeRepo(false);
        const remote = mkdtempSync(join(tmpdir(), 'pre-push-dvc-remote-'));
        dirs.push(remote);
        const media = 'media/story/backgrounds';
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
        dvc('remote', 'add', '-d', 'storage', remote);
        // A contributor's global cache.dir must not make this test's deleted
        // cache reappear: pin the cache to this repository.
        dvc('cache', 'dir', join(repo.root, '.dvc', 'cache'), '--local');
        mkdirSync(join(repo.root, media), { recursive: true });
        writeFileSync(join(repo.root, media, 'a.png'), 'base');
        dvc('add', '-q', media);
        const base = commit(repo, {}, 'base');
        writeFileSync(join(repo.root, media, 'a.png'), 'revision one');
        dvc('add', '-q', media);
        const tip = commit(repo, {}, 'revision one');
        rmSync(join(repo.root, '.dvc', 'cache'), {
            recursive: true,
            force: true,
        });

        const result = runHook(
            repo,
            [pushLine('refs/heads/feature', tip, base)],
            {},
            process.env.PATH ?? '/usr/bin:/bin'
        );

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain(
            'the local DVC cache is missing objects'
        );
    }, 60_000);

    it('accepts a revision the remote already has when the local cache is empty', () => {
        const repo = makeRepo(false);
        const remote = mkdtempSync(join(tmpdir(), 'pre-push-dvc-remote-'));
        dirs.push(remote);
        const media = 'media/story/backgrounds';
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
        dvc('remote', 'add', '-d', 'storage', remote);
        dvc('cache', 'dir', join(repo.root, '.dvc', 'cache'), '--local');
        mkdirSync(join(repo.root, media), { recursive: true });
        writeFileSync(join(repo.root, media, 'a.png'), 'base');
        dvc('add', '-q', media);
        const base = commit(repo, {}, 'base');
        writeFileSync(join(repo.root, media, 'a.png'), 'revision one');
        dvc('add', '-q', media);
        const tip = commit(repo, {}, 'revision one');
        dvc('push', '-q', '--', `${media}.dvc`);
        rmSync(join(repo.root, '.dvc', 'cache'), {
            recursive: true,
            force: true,
        });
        rmSync(join(repo.root, media), { recursive: true, force: true });

        const result = runHook(
            repo,
            [pushLine('refs/heads/feature', tip, base)],
            {},
            process.env.PATH ?? '/usr/bin:/bin'
        );

        expect(result.status).toBe(0);
    }, 60_000);

    it('pushes two successive revisions and restores each from an empty cache', () => {
        const repo = makeRepo(false);
        const remote = mkdtempSync(join(tmpdir(), 'pre-push-dvc-remote-'));
        const bare = mkdtempSync(join(tmpdir(), 'pre-push-dvc-bare-'));
        const clones = [
            mkdtempSync(join(tmpdir(), 'pre-push-clone-')),
            mkdtempSync(join(tmpdir(), 'pre-push-clone-')),
        ];
        dirs.push(remote, bare, ...clones);
        git(bare, 'init', '-q', '--bare');
        git(repo.root, 'remote', 'add', 'origin', bare);
        const media = 'media/story/backgrounds';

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
            return result.stdout.trim();
        };

        dvc('init', '-q');
        dvc('remote', 'add', '-d', 'storage', remote);
        // Keep the restores independent of any contributor-global cache.
        dvc('cache', 'dir', join(repo.root, '.dvc', 'cache'), '--local');
        mkdirSync(join(repo.root, media), { recursive: true });
        writeFileSync(join(repo.root, media, 'a.png'), 'revision zero');
        dvc('add', '-q', media);
        commit(repo, {}, 'base');
        git(repo.root, 'push', '-q', 'origin', 'main');
        git(repo.root, 'fetch', '-q', 'origin');

        writeFileSync(join(repo.root, media, 'a.png'), 'revision one');
        dvc('add', '-q', media);
        const rev1 = commit(repo, {}, 'asset revision one');
        const realPath = process.env.PATH ?? '/usr/bin:/bin';
        const first = runHook(
            repo,
            [pushLine('refs/heads/feature', rev1, zero)],
            {},
            realPath
        );
        if (first.status !== 0) throw new Error(first.stderr);

        expect(first.status).toBe(0);

        writeFileSync(join(repo.root, media, 'a.png'), 'revision two');
        dvc('add', '-q', media);
        const rev2 = commit(repo, {}, 'asset revision two');
        const second = runHook(
            repo,
            [pushLine('refs/heads/feature', rev2, rev1)],
            {},
            realPath
        );
        if (second.status !== 0) throw new Error(second.stderr);

        expect(second.status).toBe(0);

        for (const [index, revision] of [rev1, rev2].entries()) {
            const clone = clones[index];
            spawnSync('git', ['clone', '-q', repo.root, clone]);
            git(clone, 'checkout', '-q', revision);
            const cache = spawnSync(
                'dvc',
                ['cache', 'dir', join(clone, '.dvc', 'cache'), '--local'],
                { cwd: clone, encoding: 'utf8' }
            );
            expect(cache.status).toBe(0);
            const pull = spawnSync('dvc', ['pull'], {
                cwd: clone,
                encoding: 'utf8',
            });
            expect(pull.status).toBe(0);
            expect(readFileSync(join(clone, media, 'a.png'), 'utf8')).toBe(
                `revision ${index === 0 ? 'one' : 'two'}`
            );
        }
    }, 120_000);
});
