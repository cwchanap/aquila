import { readdirSync, statSync } from 'node:fs';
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
    try {
        if (!statSync(dir).isDirectory()) fail();
    } catch (error) {
        if (isMissing(error)) fail();
        throw error;
    }
}

/**
 * A DVC target that may be split into child targets: guard `<dir>.dvc` and
 * every `<dir>/*.dvc` sibling, except names the caller excludes. Train
 * Adventure's backgrounds use one target per branch (`backgrounds/_root.dvc`,
 * `backgrounds/branch_1a.dvc`, ...).
 */
export function assertHydratedTargets(
    dir: string,
    options: { exclude?: readonly string[] } = {}
): void {
    assertHydratedDirectory(dir);
    for (const name of listPointerNames(dir)) {
        if (options.exclude?.includes(name)) continue;
        assertHydratedDirectory(join(dir, name));
    }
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
