import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
    HeadObjectCommand,
    PutObjectCommand,
    S3Client,
} from '@aws-sdk/client-s3';
import { STORY_CATALOG } from '@aquila/stories/catalog';
import {
    assertHydratedDirectory,
    listPointerNames,
} from '@aquila/stories/source-assets/hydration';
import { VoiceIndexSchema, type VoiceIndex } from '@aquila/stories/voice';
import sharp from 'sharp';
import { loadR2DeliveryConfig } from './config';

/**
 * One-way sync of committed media that is not a versioned visual release
 * (story covers, ending avatars and line voice) to the R2 delivery bucket.
 * Visual releases go through the `assets` publisher instead.
 *
 * Voice line ids hash the voice and the prompt, not the audio, so a take that
 * is already published is never re-rolled in place: `.mp3` objects are
 * cache-immutable and create-only, and a differing copy under an existing key
 * is a conflict, never an overwrite. Everything else is revalidated or
 * short-lived, so a changed body just replaces the old one. Immutable objects
 * are stored before the mutable ones, so an index never points at a take that
 * is not there yet.
 */
const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';
const REVALIDATE_CACHE = 'no-cache, max-age=0, must-revalidate';
const COVER_CACHE = 'public, max-age=3600';
const CONCURRENCY = 8;

export interface MediaObject {
    key: string;
    body: Uint8Array;
    contentType: string;
    cacheControl: string;
    /** Create-only: a different body under an existing key is a conflict. */
    immutable: boolean;
}

export interface MediaSyncClient {
    send(command: HeadObjectCommand | PutObjectCommand): Promise<unknown>;
}

export interface MediaSyncReport {
    created: string[];
    updated: string[];
    unchanged: number;
    conflicts: string[];
}

function sha256(body: Uint8Array): string {
    return createHash('sha256').update(body).digest('hex');
}

async function listDirectories(root: string): Promise<string[]> {
    const entries = await readdir(root, { withFileTypes: true });
    return entries
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
        .sort();
}

function isMissingFile(error: unknown): boolean {
    return (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error.code === 'ENOENT' || error.code === 'ENOTDIR')
    );
}

async function pathExists(path: string): Promise<boolean> {
    try {
        await stat(path);
        return true;
    } catch (error) {
        if (!isMissingFile(error)) throw error;
        return false;
    }
}

function missingIndexTakes(
    index: VoiceIndex,
    files: readonly string[]
): string[] {
    const missing = new Set<string>();
    for (const lines of Object.values(index.scenes)) {
        for (const line of lines) {
            if (line === null) continue;
            const file = `${line}.mp3`;
            if (!files.includes(file)) missing.add(file);
        }
    }
    return [...missing].sort();
}

/** `<root>/<story>/<lineId>.mp3` and `<root>/<story>/index.json`. */
export async function collectVoiceObjects(
    voiceRoot: string
): Promise<MediaObject[]> {
    // A tracked story is validated even when its directory is absent, so an
    // unpulled checkout fails before any upload instead of syncing the rest.
    for (const story of listPointerNames(voiceRoot)) {
        const storyDir = join(voiceRoot, story);
        assertHydratedDirectory(storyDir);
        let indexIsFile = false;
        try {
            indexIsFile = (await stat(join(storyDir, 'index.json'))).isFile();
        } catch (error) {
            if (!isMissingFile(error)) throw error;
        }
        if (!indexIsFile) {
            throw new Error(
                `voice output ${storyDir} is tracked but has no index.json. Run: dvc pull ${storyDir}.dvc`
            );
        }
    }
    const objects: MediaObject[] = [];
    for (const story of await listDirectories(voiceRoot)) {
        const storyDir = join(voiceRoot, story);
        const files = (await readdir(storyDir)).sort();
        let indexBody: Buffer | undefined;
        if (files.includes('index.json')) {
            indexBody = await readFile(join(storyDir, 'index.json'));
            const missing = missingIndexTakes(
                VoiceIndexSchema.parse(JSON.parse(indexBody.toString('utf8'))),
                files
            );
            if (missing.length > 0) {
                throw new Error(
                    `voice output ${storyDir} index.json references missing take ${missing[0]}. Run: dvc pull ${storyDir}.dvc`
                );
            }
        }
        for (const file of files) {
            const isIndex = file === 'index.json';
            if (!isIndex && !file.endsWith('.mp3')) continue;
            objects.push({
                key: `vn/voice/${story}/${file}`,
                body:
                    isIndex && indexBody
                        ? indexBody
                        : await readFile(join(storyDir, file)),
                contentType: isIndex ? 'application/json' : 'audio/mpeg',
                cacheControl: isIndex ? REVALIDATE_CACHE : IMMUTABLE_CACHE,
                immutable: !isIndex,
            });
        }
    }
    return objects;
}

/** `<mediaRoot>/<story>/covers/cover.png` becomes `vn/covers/<story>.webp`. */
export async function collectCoverObjects(
    mediaRoot: string
): Promise<MediaObject[]> {
    const objects: MediaObject[] = [];
    for (const story of await listDirectories(mediaRoot)) {
        const coversDir = join(mediaRoot, story, 'covers');
        assertHydratedDirectory(coversDir);
        let tracked = false;
        try {
            tracked = (await stat(`${coversDir}.dvc`)).isFile();
        } catch (error) {
            if (!isMissingFile(error)) throw error;
        }
        let source: Buffer;
        try {
            source = await readFile(join(coversDir, 'cover.png'));
        } catch (error) {
            // An ordinary story without a cover is not an error; anything
            // other than absence is a real I/O failure.
            if (!isMissingFile(error)) throw error;
            if (tracked) {
                throw new Error(
                    `cover source ${join(coversDir, 'cover.png')} is missing from tracked output ${coversDir}.dvc. Run: dvc pull ${coversDir}.dvc`,
                    { cause: error }
                );
            }
            continue;
        }
        objects.push({
            key: `vn/covers/${story}.webp`,
            // Crop to the card's 2:3 box centred on the salient region.
            body: await sharp(source)
                .resize({
                    width: 480,
                    height: 720,
                    fit: 'cover',
                    position: 'attention',
                })
                .webp({ quality: 85, effort: 6 })
                .toBuffer(),
            contentType: 'image/webp',
            cacheControl: COVER_CACHE,
            immutable: false,
        });
    }
    return objects;
}

/**
 * `<mediaRoot>/<story>/endings/<id>.png` becomes
 * `vn/endings/<story>/<id>.webp`, checked against the story's ending list.
 */
export async function collectEndingObjects(
    mediaRoot: string,
    endingsByStory: ReadonlyMap<string, ReadonlySet<string>>
): Promise<MediaObject[]> {
    const objects: MediaObject[] = [];
    for (const story of await listDirectories(mediaRoot)) {
        const endingsDir = join(mediaRoot, story, 'endings');
        const endingIds = endingsByStory.get(story);
        if (!endingIds) {
            if (
                (await pathExists(endingsDir)) ||
                (await pathExists(`${endingsDir}.dvc`))
            ) {
                throw new Error(
                    `ending avatar output ${endingsDir} belongs to story "${story}", which is not in the catalog`
                );
            }
            continue;
        }
        assertHydratedDirectory(endingsDir);
        let entries;
        try {
            entries = await readdir(endingsDir, { withFileTypes: true });
        } catch (error) {
            // A story with no endings folder or pointer is normal.
            if (isMissingFile(error)) continue;
            throw error;
        }
        const unsupported = entries
            .filter(
                entry =>
                    !entry.isFile() ||
                    (entry.name !== '.gitignore' &&
                        !entry.name.endsWith('.png'))
            )
            .map(entry => entry.name)
            .sort();
        if (unsupported.length > 0) {
            throw new Error(
                `ending avatar folder ${endingsDir} contains unsupported entries: ${unsupported.join(', ')}; only lowercase .png files and .gitignore are allowed`
            );
        }
        const pngs = entries
            .filter(entry => entry.isFile() && entry.name.endsWith('.png'))
            .map(entry => entry.name)
            .sort();
        if (pngs.length === 0) {
            throw new Error(
                `ending avatar folder ${endingsDir} has no .png files`
            );
        }
        for (const file of pngs) {
            const id = file.slice(0, -'.png'.length);
            if (!endingIds.has(id)) {
                throw new Error(
                    `ending avatar ${join(endingsDir, file)} names "${id}", which is not in the ending list of "${story}"`
                );
            }
            objects.push({
                key: `vn/endings/${story}/${id}.webp`,
                // Square avatar crop centred on the salient region.
                body: await sharp(await readFile(join(endingsDir, file)))
                    .resize({
                        width: 256,
                        height: 256,
                        fit: 'cover',
                        position: 'attention',
                    })
                    .webp({ quality: 85, effort: 6 })
                    .toBuffer(),
                contentType: 'image/webp',
                cacheControl: COVER_CACHE,
                immutable: false,
            });
        }
    }
    return objects;
}

function isMissing(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false;
    const { name, $metadata } = error as {
        name?: unknown;
        $metadata?: { httpStatusCode?: number };
    };
    return name === 'NotFound' || $metadata?.httpStatusCode === 404;
}

async function syncOne(
    client: MediaSyncClient,
    bucket: string,
    object: MediaObject,
    dryRun: boolean,
    report: MediaSyncReport
): Promise<void> {
    const digest = sha256(object.body);
    let existing:
        | {
              Metadata?: Record<string, string>;
              ContentType?: string;
              CacheControl?: string;
          }
        | undefined;
    try {
        existing = (await client.send(
            new HeadObjectCommand({ Bucket: bucket, Key: object.key })
        )) as typeof existing;
    } catch (error) {
        if (!isMissing(error)) throw error;
    }
    if (
        existing?.Metadata?.sha256 === digest &&
        existing.ContentType === object.contentType &&
        existing.CacheControl === object.cacheControl
    ) {
        report.unchanged += 1;
        return;
    }
    if (existing && object.immutable) {
        report.conflicts.push(object.key);
        return;
    }
    if (!dryRun) {
        await client.send(
            new PutObjectCommand({
                Bucket: bucket,
                Key: object.key,
                Body: object.body,
                ContentType: object.contentType,
                CacheControl: object.cacheControl,
                Metadata: { sha256: digest },
            })
        );
    }
    (existing ? report.updated : report.created).push(object.key);
}

/**
 * The per-key lines a dry run prints: a count alone cannot prove which voice
 * take or cover the cutover would publish.
 */
export function dryRunChangeLines(report: MediaSyncReport): string[] {
    return [
        ...report.created.map(key => `would create: ${key}`),
        ...report.updated.map(key => `would update: ${key}`),
    ];
}

export async function syncMediaObjects(
    client: MediaSyncClient,
    bucket: string,
    objects: readonly MediaObject[],
    options: { dryRun?: boolean } = {}
): Promise<MediaSyncReport> {
    const report: MediaSyncReport = {
        created: [],
        updated: [],
        unchanged: 0,
        conflicts: [],
    };
    const runPhase = async (phase: MediaObject[]): Promise<void> => {
        const queue = [...phase];
        const workers = Array.from(
            { length: Math.min(CONCURRENCY, queue.length) },
            async () => {
                for (let next = queue.shift(); next; next = queue.shift()) {
                    await syncOne(
                        client,
                        bucket,
                        next,
                        options.dryRun ?? false,
                        report
                    );
                }
            }
        );
        await Promise.all(workers);
    };
    await runPhase(objects.filter(item => item.immutable));
    // A conflicting take is skipped, not thrown, so without this check the
    // index that references it would still go live before the run fails.
    if (report.conflicts.length === 0) {
        await runPhase(objects.filter(item => !item.immutable));
    }
    report.created.sort();
    report.updated.sort();
    report.conflicts.sort();
    return report;
}

function repoPath(relative: string): string {
    return resolve(
        fileURLToPath(new URL('../../..', import.meta.url)),
        relative
    );
}

export async function runMediaSync(argv: string[]): Promise<number> {
    const { values } = parseArgs({
        args: argv,
        options: {
            'dry-run': { type: 'boolean' },
            'validate-only': { type: 'boolean' },
            'voice-root': { type: 'string' },
            'media-root': { type: 'string' },
        },
    });
    const mediaRoot = values['media-root'] ?? repoPath('packages/assets/media');
    const endingsByStory = new Map<string, Set<string>>(
        STORY_CATALOG.map(entry => [
            entry.id,
            new Set(entry.endings.map(ending => ending.id)),
        ])
    );
    const objects = [
        ...(await collectVoiceObjects(
            values['voice-root'] ?? repoPath('packages/assets/voice')
        )),
        ...(await collectCoverObjects(mediaRoot)),
        ...(await collectEndingObjects(mediaRoot, endingsByStory)),
    ];
    if (values['validate-only'] === true) {
        console.log(`Validated media sources: ${objects.length}`);
        return 0;
    }
    const accessKeyId = process.env.R2_RELEASE_ACCESS_KEY_ID;
    const secretAccessKey = process.env.R2_RELEASE_SECRET_ACCESS_KEY;
    if (!accessKeyId || !secretAccessKey) {
        console.error(
            'R2_RELEASE_ACCESS_KEY_ID and R2_RELEASE_SECRET_ACCESS_KEY must be set'
        );
        return 1;
    }
    const config = await loadR2DeliveryConfig();
    const client = new S3Client({
        region: 'auto',
        endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
        credentials: { accessKeyId, secretAccessKey },
    });
    try {
        const dryRun = values['dry-run'] === true;
        const report = await syncMediaObjects(
            client,
            config.buckets.delivery,
            objects,
            { dryRun }
        );
        console.log(
            `${dryRun ? 'Dry run: ' : ''}${report.created.length} created, ` +
                `${report.updated.length} updated, ${report.unchanged} unchanged, ` +
                `${report.conflicts.length} conflicts`
        );
        if (dryRun) {
            // A no-op is only proven by an explicitly empty list, and any
            // planned change is named by key.
            for (const line of dryRunChangeLines(report)) console.log(line);
        }
        for (const key of report.conflicts) {
            console.error(
                `conflict: ${key} already exists with different content or headers`
            );
        }
        return report.conflicts.length === 0 ? 0 : 1;
    } finally {
        client.destroy();
    }
}

/* v8 ignore next 4 */
if ((import.meta as ImportMeta & { main?: boolean }).main === true) {
    process.exitCode = await runMediaSync(process.argv.slice(2));
}
