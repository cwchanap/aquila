import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    collectCoverObjects,
    collectEndingObjects,
    collectVoiceObjects,
    dryRunChangeLines,
    runMediaSync,
    syncMediaObjects,
    type MediaObject,
    type MediaSyncClient,
} from '../media-sync';

interface Stored {
    sha256: string;
    contentType: string;
    cacheControl: string;
}

/** In-memory bucket that answers Head and Put like R2. */
function fakeBucket(initial: Record<string, Stored> = {}) {
    const stored = new Map(Object.entries(initial));
    const puts: string[] = [];
    const client: MediaSyncClient = {
        async send(command) {
            if (command instanceof HeadObjectCommand) {
                const object = stored.get(command.input.Key!);
                if (!object) {
                    throw Object.assign(new Error('missing'), {
                        name: 'NotFound',
                        $metadata: { httpStatusCode: 404 },
                    });
                }
                return {
                    Metadata: { sha256: object.sha256 },
                    ContentType: object.contentType,
                    CacheControl: object.cacheControl,
                };
            }
            const put = command as PutObjectCommand;
            puts.push(put.input.Key!);
            stored.set(put.input.Key!, {
                sha256: put.input.Metadata!.sha256,
                contentType: put.input.ContentType!,
                cacheControl: put.input.CacheControl!,
            });
            return {};
        },
    };
    return { client, puts, stored };
}

function object(overrides: Partial<MediaObject> = {}): MediaObject {
    return {
        key: 'vn/voice/story/aaaaaaaaaaaaaa.mp3',
        body: new TextEncoder().encode('take'),
        contentType: 'audio/mpeg',
        cacheControl: 'public, max-age=31536000, immutable',
        immutable: true,
        ...overrides,
    };
}

function stored(body: MediaObject): Stored {
    return {
        sha256: createHash('sha256').update(body.body).digest('hex'),
        contentType: body.contentType,
        cacheControl: body.cacheControl,
    };
}

const EMPTY_VOICE_INDEX = JSON.stringify({
    schemaVersion: 2,
    language: 'ja',
    scenes: {},
});

const ENDINGS_BY_STORY = new Map([
    ['day_4012', new Set(['b1a_act4', 'b1b_act4'])],
    ['train_adventure', new Set(['b1b_b2c_actEpilogue'])],
]);

async function writePng(path: string): Promise<void> {
    await sharp({
        create: {
            width: 900,
            height: 900,
            channels: 3,
            background: '#336699',
        },
    })
        .png()
        .toFile(path);
}

describe('syncMediaObjects', () => {
    it('creates missing objects and skips identical ones', async () => {
        const existing = object({ key: 'vn/voice/story/bbbbbbbbbbbbbb.mp3' });
        const { client, puts } = fakeBucket({
            [existing.key]: stored(existing),
        });

        const report = await syncMediaObjects(client, 'bucket', [
            object(),
            existing,
        ]);

        expect(report).toEqual({
            created: ['vn/voice/story/aaaaaaaaaaaaaa.mp3'],
            updated: [],
            unchanged: 1,
            conflicts: [],
        });
        expect(puts).toEqual(['vn/voice/story/aaaaaaaaaaaaaa.mp3']);
    });

    it('replaces a changed mutable object', async () => {
        const index = object({
            key: 'vn/voice/story/index.json',
            contentType: 'application/json',
            cacheControl: 'no-cache, max-age=0, must-revalidate',
            immutable: false,
        });
        const { client, puts } = fakeBucket({
            [index.key]: { ...stored(index), sha256: 'stale' },
        });

        const report = await syncMediaObjects(client, 'bucket', [index]);

        expect(report.updated).toEqual([index.key]);
        expect(puts).toEqual([index.key]);
    });

    it('never overwrites an immutable object with different bytes', async () => {
        const take = object();
        const { client, puts } = fakeBucket({
            [take.key]: { ...stored(take), sha256: 'different' },
        });

        const report = await syncMediaObjects(client, 'bucket', [take]);

        expect(report.conflicts).toEqual([take.key]);
        expect(puts).toEqual([]);
    });

    it('writes nothing on a dry run but still reports what would change', async () => {
        const { client, puts } = fakeBucket();

        const report = await syncMediaObjects(client, 'bucket', [object()], {
            dryRun: true,
        });

        expect(report.created).toEqual(['vn/voice/story/aaaaaaaaaaaaaa.mp3']);
        expect(puts).toEqual([]);
    });

    it('names every key a dry run would create or change, and none for a no-op', async () => {
        const take = object();
        const index = object({
            key: 'vn/voice/story/index.json',
            contentType: 'application/json',
            cacheControl: 'no-cache, max-age=0, must-revalidate',
            immutable: false,
        });
        const { client } = fakeBucket({
            [index.key]: { ...stored(index), sha256: 'stale' },
        });

        const report = await syncMediaObjects(client, 'bucket', [take, index], {
            dryRun: true,
        });

        expect(dryRunChangeLines(report)).toEqual([
            'would create: vn/voice/story/aaaaaaaaaaaaaa.mp3',
            'would update: vn/voice/story/index.json',
        ]);

        const clean = await syncMediaObjects(
            fakeBucket({ [take.key]: stored(take) }).client,
            'bucket',
            [take],
            { dryRun: true }
        );
        expect(dryRunChangeLines(clean)).toEqual([]);
    });

    it('stores takes before the index that points at them', async () => {
        const index = object({
            key: 'vn/voice/story/index.json',
            contentType: 'application/json',
            cacheControl: 'no-cache, max-age=0, must-revalidate',
            immutable: false,
        });
        const take = object();
        const puts: string[] = [];
        const client: MediaSyncClient = {
            async send(command) {
                if (command instanceof HeadObjectCommand) {
                    throw Object.assign(new Error('missing'), {
                        name: 'NotFound',
                        $metadata: { httpStatusCode: 404 },
                    });
                }
                const key = (command as PutObjectCommand).input.Key!;
                // The take is slow, so a concurrent index would finish first.
                await new Promise(resolve =>
                    setTimeout(resolve, key.endsWith('.mp3') ? 20 : 0)
                );
                puts.push(key);
                return {};
            },
        };

        await syncMediaObjects(client, 'bucket', [index, take]);

        expect(puts).toEqual([take.key, index.key]);
    });

    it('does not publish the index when a take fails to upload', async () => {
        const index = object({
            key: 'vn/voice/story/index.json',
            contentType: 'application/json',
            cacheControl: 'no-cache, max-age=0, must-revalidate',
            immutable: false,
        });
        const take = object();
        const puts: string[] = [];
        const client: MediaSyncClient = {
            async send(command) {
                if (command instanceof HeadObjectCommand) {
                    throw Object.assign(new Error('missing'), {
                        name: 'NotFound',
                        $metadata: { httpStatusCode: 404 },
                    });
                }
                const key = (command as PutObjectCommand).input.Key!;
                if (key.endsWith('.mp3')) throw new Error('upload failed');
                puts.push(key);
                return {};
            },
        };

        await expect(
            syncMediaObjects(client, 'bucket', [index, take])
        ).rejects.toThrow('upload failed');
        expect(puts).toEqual([]);
    });

    it('does not publish the index when a take conflicts', async () => {
        const index = object({
            key: 'vn/voice/story/index.json',
            contentType: 'application/json',
            cacheControl: 'no-cache, max-age=0, must-revalidate',
            immutable: false,
        });
        const take = object();
        const { client, puts } = fakeBucket({
            [take.key]: { ...stored(take), sha256: 'different' },
            [index.key]: { ...stored(index), sha256: 'stale' },
        });

        const report = await syncMediaObjects(client, 'bucket', [index, take]);

        expect(report.conflicts).toEqual([take.key]);
        expect(report.updated).toEqual([]);
        expect(puts).toEqual([]);
    });

    it('surfaces storage errors other than a missing object', async () => {
        const client: MediaSyncClient = {
            async send() {
                throw Object.assign(new Error('boom'), {
                    $metadata: { httpStatusCode: 500 },
                });
            },
        };

        await expect(
            syncMediaObjects(client, 'bucket', [object()])
        ).rejects.toThrow('boom');
    });
});

describe('collecting media from disk', () => {
    let root: string;

    beforeEach(async () => {
        root = await mkdtemp(join(tmpdir(), 'media-sync-'));
    });

    afterEach(async () => {
        await rm(root, { recursive: true, force: true });
    });

    it('maps voice files to immutable takes and a revalidated index', async () => {
        await mkdir(join(root, 'story_a'));
        await writeFile(join(root, 'story_a', 'index.json'), EMPTY_VOICE_INDEX);
        await writeFile(join(root, 'story_a', '0123456789abcd.mp3'), 'mp3');
        await writeFile(join(root, 'story_a', 'notes.txt'), 'ignored');

        const objects = await collectVoiceObjects(root);

        expect(objects.map(item => item.key)).toEqual([
            'vn/voice/story_a/0123456789abcd.mp3',
            'vn/voice/story_a/index.json',
        ]);
        const [take, index] = objects;
        expect(take).toMatchObject({
            contentType: 'audio/mpeg',
            cacheControl: 'public, max-age=31536000, immutable',
            immutable: true,
        });
        expect(index).toMatchObject({
            contentType: 'application/json',
            cacheControl: 'no-cache, max-age=0, must-revalidate',
            immutable: false,
        });
    });

    it('fails voice collection when a tracked story was never pulled', async () => {
        await writeFile(join(root, 'story_a.dvc'), 'outs:\n');

        await expect(collectVoiceObjects(root)).rejects.toThrow(
            `dvc pull ${join(root, 'story_a')}.dvc`
        );
    });

    it('requires index.json in a tracked voice output', async () => {
        await writeFile(join(root, 'story_a.dvc'), 'outs:\n');
        await mkdir(join(root, 'story_a'));

        await expect(collectVoiceObjects(root)).rejects.toThrow(
            'has no index.json'
        );
    });

    it('collects a hydrated tracked voice output', async () => {
        await writeFile(join(root, 'story_a.dvc'), 'outs:\n');
        await mkdir(join(root, 'story_a'));
        await writeFile(join(root, 'story_a', 'index.json'), EMPTY_VOICE_INDEX);

        const objects = await collectVoiceObjects(root);

        expect(objects.map(item => item.key)).toEqual([
            'vn/voice/story_a/index.json',
        ]);
    });

    it('refuses a voice index whose take was never pulled', async () => {
        await writeFile(join(root, 'story_a.dvc'), 'outs:\n');
        await mkdir(join(root, 'story_a'));
        await writeFile(
            join(root, 'story_a', 'index.json'),
            JSON.stringify({
                schemaVersion: 2,
                language: 'ja',
                scenes: {
                    scene_1: [null, '0123456789abcd'],
                },
            })
        );

        await expect(collectVoiceObjects(root)).rejects.toThrow(
            'index.json references missing take 0123456789abcd.mp3'
        );
    });

    it('fails cover collection when a tracked cover was never pulled', async () => {
        await mkdir(join(root, 'story_a'));
        await writeFile(join(root, 'story_a', 'covers.dvc'), 'outs:\n');

        await expect(collectCoverObjects(root)).rejects.toThrow(
            `dvc pull ${join(root, 'story_a', 'covers')}.dvc`
        );
    });

    it('fails cover collection when a tracked cover file is missing', async () => {
        await mkdir(join(root, 'story_a', 'covers'), { recursive: true });
        await writeFile(join(root, 'story_a', 'covers.dvc'), 'outs:\n');

        await expect(collectCoverObjects(root)).rejects.toThrow(
            'is missing from tracked output'
        );
    });

    it('skips an ordinary story with no cover', async () => {
        await mkdir(join(root, 'story_a', 'covers'), { recursive: true });
        await mkdir(join(root, 'story_b', 'characters'), { recursive: true });

        await expect(collectCoverObjects(root)).resolves.toEqual([]);
    });

    it('propagates a cover read error that is not absence', async () => {
        await mkdir(join(root, 'story_a', 'covers', 'cover.png'), {
            recursive: true,
        });

        await expect(collectCoverObjects(root)).rejects.toMatchObject({
            code: 'EISDIR',
        });
    });

    it('crops each story cover to a 480x720 webp', async () => {
        await mkdir(join(root, 'story_a', 'covers'), { recursive: true });
        await mkdir(join(root, 'story_b', 'characters'), { recursive: true });
        await sharp({
            create: {
                width: 900,
                height: 900,
                channels: 3,
                background: '#336699',
            },
        })
            .png()
            .toFile(join(root, 'story_a', 'covers', 'cover.png'));

        const objects = await collectCoverObjects(root);

        expect(objects).toHaveLength(1);
        expect(objects[0]).toMatchObject({
            key: 'vn/covers/story_a.webp',
            contentType: 'image/webp',
            immutable: false,
        });
        const metadata = await sharp(objects[0].body).metadata();
        expect(metadata).toMatchObject({
            format: 'webp',
            width: 480,
            height: 720,
        });
    });

    it('maps ending avatars to 256x256 webps', async () => {
        await mkdir(join(root, 'day_4012', 'endings'), { recursive: true });
        await writeFile(
            join(root, 'day_4012', 'endings', '.gitignore'),
            '/b1a_act4.png\n'
        );
        await writePng(join(root, 'day_4012', 'endings', 'b1a_act4.png'));

        const objects = await collectEndingObjects(root, ENDINGS_BY_STORY);

        expect(objects).toHaveLength(1);
        expect(objects[0]).toMatchObject({
            key: 'vn/endings/day_4012/b1a_act4.webp',
            contentType: 'image/webp',
            cacheControl: 'public, max-age=3600',
            immutable: false,
        });
        const metadata = await sharp(objects[0].body).metadata();
        expect(metadata).toMatchObject({
            format: 'webp',
            width: 256,
            height: 256,
        });
    });

    it.each([
        ['a non-png avatar', 'b1a_act4.jpg'],
        ['an uppercase png extension', 'b1a_act4.PNG'],
        ['a nested directory', 'nested'],
    ])('rejects %s in an endings folder', async (_label, entryName) => {
        const endingsDir = join(root, 'day_4012', 'endings');
        await mkdir(endingsDir, { recursive: true });
        await writePng(join(endingsDir, 'b1a_act4.png'));
        if (entryName === 'nested') {
            await mkdir(join(endingsDir, entryName));
        } else {
            await writeFile(join(endingsDir, entryName), 'unexpected');
        }

        await expect(
            collectEndingObjects(root, ENDINGS_BY_STORY)
        ).rejects.toThrow('contains unsupported entries');
    });

    it('skips a story with no endings folder or pointer', async () => {
        await mkdir(join(root, 'day_4012', 'covers'), { recursive: true });

        await expect(
            collectEndingObjects(root, ENDINGS_BY_STORY)
        ).resolves.toEqual([]);
    });

    it('fails on an endings folder for a story outside the catalog', async () => {
        await mkdir(join(root, 'unknown_story', 'endings'), {
            recursive: true,
        });
        await writePng(join(root, 'unknown_story', 'endings', 'b1a_act4.png'));

        await expect(
            collectEndingObjects(root, ENDINGS_BY_STORY)
        ).rejects.toThrow(
            `${join(root, 'unknown_story', 'endings')} belongs to story "unknown_story", which is not in the catalog`
        );
    });

    it.each(['b1b_b2b_b3a_act30.png', 'b1b_b2c_actEpilogeu.png'])(
        'fails on an unlisted or misspelled ending avatar %s',
        async file => {
            await mkdir(join(root, 'train_adventure', 'endings'), {
                recursive: true,
            });
            await writePng(join(root, 'train_adventure', 'endings', file));

            await expect(
                collectEndingObjects(root, ENDINGS_BY_STORY)
            ).rejects.toThrow(
                `${join(root, 'train_adventure', 'endings', file)} names "${file.slice(0, -'.png'.length)}", which is not in the ending list of "train_adventure"`
            );
        }
    );

    it('fails when a tracked endings folder was never pulled', async () => {
        await mkdir(join(root, 'day_4012'));
        await writeFile(join(root, 'day_4012', 'endings.dvc'), 'outs:\n');

        await expect(
            collectEndingObjects(root, ENDINGS_BY_STORY)
        ).rejects.toThrow(`dvc pull ${join(root, 'day_4012', 'endings')}.dvc`);
    });

    it('fails on a pulled endings folder with no .png', async () => {
        await mkdir(join(root, 'day_4012', 'endings'), { recursive: true });
        await writeFile(join(root, 'day_4012', 'endings.dvc'), 'outs:\n');
        await writeFile(
            join(root, 'day_4012', 'endings', '.gitignore'),
            '/b1a_act4.png\n'
        );

        await expect(
            collectEndingObjects(root, ENDINGS_BY_STORY)
        ).rejects.toThrow('has no .png files');
    });
});

describe('runMediaSync', () => {
    let root: string;
    let voiceRoot: string;
    let mediaRoot: string;

    beforeEach(async () => {
        root = await mkdtemp(join(tmpdir(), 'media-sync-run-'));
        voiceRoot = join(root, 'voice');
        mediaRoot = join(root, 'media');
        await mkdir(voiceRoot);
        await mkdir(mediaRoot);
        vi.stubEnv('R2_RELEASE_ACCESS_KEY_ID', '');
        vi.stubEnv('R2_RELEASE_SECRET_ACCESS_KEY', '');
    });

    afterEach(async () => {
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
        await rm(root, { recursive: true, force: true });
    });

    const args = () => ['--voice-root', voiceRoot, '--media-root', mediaRoot];

    it('validates ending avatars without R2 credentials', async () => {
        const endingsDir = join(mediaRoot, 'day_4012', 'endings');
        await mkdir(endingsDir, { recursive: true });
        await writePng(join(endingsDir, 'b1a_act4.png'));
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});

        await expect(
            runMediaSync(['--validate-only', ...args()])
        ).resolves.toBe(0);
        expect(log).toHaveBeenCalledWith('Validated media sources: 1');
    });

    it('rejects an unlisted ending avatar in validate-only mode', async () => {
        const endingsDir = join(mediaRoot, 'day_4012', 'endings');
        await mkdir(endingsDir, { recursive: true });
        await writePng(join(endingsDir, 'b1a_act4.png'));
        await writePng(join(endingsDir, 'b1a_act5.png'));

        await expect(
            runMediaSync(['--validate-only', ...args()])
        ).rejects.toThrow('is not in the ending list');
    });

    it('still requires R2 credentials for a real sync', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});

        await expect(runMediaSync(args())).resolves.toBe(1);
        expect(error).toHaveBeenCalledWith(
            'R2_RELEASE_ACCESS_KEY_ID and R2_RELEASE_SECRET_ACCESS_KEY must be set'
        );
    });
});
