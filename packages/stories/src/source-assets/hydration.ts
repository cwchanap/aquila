import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Authoring payload directories under `packages/assets` are DVC directory
 * targets. Their checkout is the real directory; Git only carries the sibling
 * `<dir>.dvc` pointer. A pointer without its directory means the sources were
 * never pulled, so a consumer must stop with the exact command instead of
 * treating every file as absent (which would pay to regenerate voice or sound,
 * or silently drop it from a release).
 *
 * This is a cheap missing-output guard, not proof that a restored directory is
 * complete: a partially pulled directory can still miss files.
 */
export function assertHydratedDirectory(dir: string): void {
    const pointer = `${dir}.dvc`;
    try {
        if (!statSync(pointer).isFile()) return;
    } catch (error) {
        if (isMissing(error)) return;
        throw error;
    }

    const fail = (): never => {
        throw new Error(
            `${dir} is not hydrated (its DVC pointer ${pointer} exists). Run: dvc pull ${pointer}`
        );
    };
    const fileTarget = /md5:\s*[0-9a-f]+\s*$/m.test(
        readFileSync(pointer, 'utf8')
    );
    try {
        const output = statSync(dir);
        if (fileTarget ? !output.isFile() : !output.isDirectory()) fail();
    } catch (error) {
        if (isMissing(error)) fail();
        throw error;
    }
}

/**
 * A DVC target that may be split into child targets: guard `<dir>.dvc` and
 * every nested `.dvc` sibling, except names the caller excludes.
 * Train Adventure's backgrounds use one target per branch
 * (`backgrounds/_root.dvc`, `backgrounds/branch_1a.dvc`, ...).
 */
export function assertHydratedTargets(
    dir: string,
    options: { exclude?: readonly string[] } = {}
): void {
    assertHydratedDirectory(dir);
    for (const name of listNestedPointerNames(dir)) {
        const excluded = options.exclude?.some(
            exclude => name === exclude || name.startsWith(`${exclude}/`)
        );
        if (excluded) continue;
        assertHydratedDirectory(join(dir, name));
    }
}

function listNestedPointerNames(root: string): string[] {
    const names: string[] = [];
    const walk = (dir: string, prefix: string): void => {
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        } catch (error) {
            if (isMissing(error)) return;
            throw error;
        }
        const pointers = new Set(
            entries
                .filter(entry => entry.isFile() && entry.name.endsWith('.dvc'))
                .map(entry => entry.name.slice(0, -'.dvc'.length))
        );
        for (const name of pointers) {
            names.push(prefix ? `${prefix}/${name}` : name);
        }
        for (const entry of entries) {
            // A tracked output cannot contain another target, so do not walk it.
            if (entry.isDirectory() && !pointers.has(entry.name)) {
                walk(
                    join(dir, entry.name),
                    prefix ? `${prefix}/${entry.name}` : entry.name
                );
            }
        }
    };
    walk(root, '');
    return names.sort();
}

/** Story ids of the sibling `<story>.dvc` pointers in a DVC root. */
export function listPointerNames(root: string): string[] {
    let entries;
    try {
        entries = readdirSync(root, { withFileTypes: true });
    } catch (error) {
        if (isMissing(error)) return [];
        throw error;
    }
    return entries
        .filter(entry => entry.isFile() && entry.name.endsWith('.dvc'))
        .map(entry => entry.name.slice(0, -'.dvc'.length))
        .sort();
}

function isMissing(error: unknown): boolean {
    return (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error.code === 'ENOENT' || error.code === 'ENOTDIR')
    );
}
