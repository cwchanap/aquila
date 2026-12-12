import sharp from 'sharp';
import {
    RUNTIME_ASSET_CACHE_POLICY,
    canonicalJson,
    isSha256,
    qualifyAssetIdentity,
    type ActiveReleasePointerV1,
    type ManifestByteSha256,
    type PublicationTarget,
    type RuntimeAssetEntryV1,
} from '@aquila/stories/runtime-assets';
import { assertDecodedFormat, verifyStoredRelease } from './candidate-verifier';
import { sha256Bytes } from './hash';
import { requiredMetadataMatches } from './immutable-candidate';
import type { EncodeAssetInput } from './image-encoder';
import type { ResolvedSource } from './source-files';
import type {
    DeliveryStore,
    ImmutableCreateRequest,
} from './stores/delivery-store';
import type {
    EncodedAsset,
    EncodedVariant,
    EncoderFingerprintV1,
} from './types';

const cacheControl =
    RUNTIME_ASSET_CACHE_POLICY.immutableRelease.responseCacheControl;
const encoder = new TextEncoder();

// Runtime manifests deliberately contain no authoring or encoder metadata.
// Bind each input to the exact manifest that was verified after encoding it.
// Only opaque digests go into the delivery bucket.
export function hashEncodingInputs(
    sources: readonly ResolvedSource[],
    fingerprint: EncoderFingerprintV1
): Map<string, string> {
    const inputs = new Map<string, string>();
    for (const source of sources) {
        const identity = qualifyAssetIdentity(source.identity);
        const input = canonicalJson({
            identity,
            fingerprint: { ...fingerprint },
            source: sha256Bytes(source.bytes),
        });
        inputs.set(identity, sha256Bytes(encoder.encode(input)));
    }
    return inputs;
}

function indexPrefix(manifestSha256: ManifestByteSha256): string {
    return `vn/encoding-cache/v1/${manifestSha256}/`;
}

function indexKey(
    manifestSha256: ManifestByteSha256,
    bytes: Uint8Array
): string {
    return `${indexPrefix(manifestSha256)}${sha256Bytes(bytes)}.json`;
}

function inputToken(
    manifestSha256: ManifestByteSha256,
    digest: string
): string {
    return sha256Bytes(encoder.encode(manifestSha256 + digest));
}

export function buildEncodingIndex(
    manifestSha256: ManifestByteSha256,
    inputs: ReadonlyMap<string, string>
): ImmutableCreateRequest {
    const tokens = Array.from(inputs.values(), digest =>
        inputToken(manifestSha256, digest)
    ).sort();
    const bytes = encoder.encode(JSON.stringify(tokens));
    return {
        key: indexKey(manifestSha256, bytes),
        bytes,
        contentType: 'application/json',
        cacheControl,
    };
}

// Different sources or encoder builds can produce identical outputs.
// Keep each verified input set immutable under the same manifest prefix.
async function loadInputTokens(
    store: DeliveryStore,
    manifestSha256: ManifestByteSha256
): Promise<Set<string>> {
    const prefix = indexPrefix(manifestSha256);
    const tokens = new Set<string>();
    for await (const key of store.listKeys(prefix)) {
        if (
            !key.startsWith(prefix) ||
            !/^[a-f0-9]{64}\.json$/.test(key.slice(prefix.length))
        ) {
            continue;
        }
        let values: unknown;
        try {
            const { bytes } = await store.read(key);
            if (key !== indexKey(manifestSha256, bytes)) continue;
            values = JSON.parse(new TextDecoder().decode(bytes));
        } catch {
            // Each index stands alone. A bad one must not invalidate its siblings.
            continue;
        }
        if (
            Array.isArray(values) &&
            values.every(value => typeof value === 'string' && isSha256(value))
        ) {
            for (const value of values) tokens.add(value);
        }
    }
    return tokens;
}

export async function loadReusableEntries(
    store: DeliveryStore,
    target: PublicationTarget,
    pointer: ActiveReleasePointerV1,
    inputs: ReadonlyMap<string, string>
): Promise<Map<string, RuntimeAssetEntryV1>> {
    const matches = new Map<string, RuntimeAssetEntryV1>();
    try {
        const { manifestSha256 } = pointer;
        const tokens = await loadInputTokens(store, manifestSha256);
        if (tokens.size === 0) return matches;
        const live = await verifyStoredRelease({
            store,
            target,
            storyId: pointer.storyId,
            releaseId: pointer.releaseId,
            expectedManifestSha256: manifestSha256,
            depth: 'shallow',
        });
        live.validatePointer(pointer);
        for (const asset of live.manifest.assets) {
            const identity = qualifyAssetIdentity(asset.identity);
            const digest = inputs.get(identity);
            if (digest && tokens.has(inputToken(manifestSha256, digest))) {
                matches.set(identity, asset);
            }
        }
    } catch {
        // The live release is only a hint. The normal candidate inspections
        // still enforce all immutable conflicts after a full encode.
        return new Map();
    }
    return matches;
}

export async function readVerifiedEncoding(
    store: DeliveryStore,
    entry: RuntimeAssetEntryV1,
    fields: Omit<EncodeAssetInput, 'bytes'>,
    sourceHasAlpha: boolean
): Promise<EncodedAsset | undefined> {
    const variants: EncodedVariant[] = [];
    let outputHasAlpha = false;
    try {
        for (const variant of [entry.variants.webp, entry.variants.avif]) {
            if (!variant) continue;
            const metadata = await store.stat(variant.path);
            if (!metadata || metadata.byteLength !== variant.byteLength) return;
            const stored = await store.read(variant.path);
            const contentType =
                variant.format === 'webp' ? 'image/webp' : 'image/avif';
            const candidate = {
                kind: 'object' as const,
                key: variant.path,
                bytes: stored.bytes,
                contentType,
                cacheControl,
            };
            if (
                !requiredMetadataMatches(metadata, candidate) ||
                !requiredMetadataMatches(stored, candidate) ||
                sha256Bytes(stored.bytes) !== variant.sha256
            ) {
                return;
            }
            const image = await sharp(stored.bytes, {
                failOn: 'warning',
                animated: false,
            }).metadata();
            assertDecodedFormat(variant.format, image, variant.path);
            if (image.width !== entry.width || image.height !== entry.height) {
                return;
            }
            if (variant.format === 'webp') {
                outputHasAlpha = image.hasAlpha ?? false;
            }
            variants.push({ ...variant, bytes: stored.bytes, contentType });
        }
    } catch {
        // Re-encode the entire asset and inspect it normally on any miss.
        return;
    }
    return {
        ...fields,
        variants,
        width: entry.width,
        height: entry.height,
        sourceHasAlpha,
        outputHasAlpha,
    };
}
