import { availableParallelism } from 'node:os';
import {
    RUNTIME_ASSET_CACHE_POLICY,
    getCurrentPointerPath,
    getReleaseManifestPath,
    parseActiveReleasePointer,
    qualifyAssetIdentity,
    validatePointerManifestPair,
    type ActiveReleasePointerV1,
    type PublicationTarget,
    type StoryAssetReleasePlanEntryV1,
} from '@aquila/stories/runtime-assets';
import { discoverAuthoringCatalog } from './authoring-catalog';
import { validatePublisherCoverage } from './coverage';
import { evaluateSourceDiagnostics } from './encoder-policy';
import {
    hashEncodingInputs,
    buildEncodingIndex,
    loadReusableEntries,
    readVerifiedEncoding,
} from './encoding-cache';
import { PublisherError } from './errors';
import { encodeAsset, getEncoderFingerprint } from './image-encoder';
import {
    inspectImmutableCandidate,
    type PlannedImmutableCandidate,
} from './immutable-candidate';
import { mapConcurrent } from './map-concurrent';
import { deriveReleasePlan, loadReleasePlan } from './release-plan';
import {
    normalizeReportDiagnostics,
    type ProgressSink,
    type PublisherReportV1,
} from './report';
import { buildPreparedRelease } from './runtime-release';
import { resolveIncludedSources, resolveSourceRoot } from './source-files';
import type {
    DeliveryStore,
    ImmutableCreateRequest,
    PointerSnapshot,
} from './stores/delivery-store';
import type {
    EncodedAsset,
    EncodedVariant,
    PreparedRelease,
    PublisherActionV1,
} from './types';

const JSON_CONTENT_TYPE = 'application/json';
const IMMUTABLE_CACHE_CONTROL =
    RUNTIME_ASSET_CACHE_POLICY.immutableRelease.responseCacheControl;
const POINTER_CACHE_CONTROL =
    RUNTIME_ASSET_CACHE_POLICY.currentPointer.responseCacheControl;
const textDecoder = new TextDecoder('utf-8', { fatal: true });
// AVIF encoding takes about 20 seconds per background on one core and each
// encode is single-threaded, so encode as many assets at once as there are
// cores. Capped so a big machine does not hold dozens of encoders in memory.
const ENCODE_CONCURRENCY = Math.max(1, Math.min(availableParallelism(), 8));

export interface BuildPublicationPlanOptions {
    readonly repositoryRoot: string;
    readonly storyId: string;
    readonly target: PublicationTarget;
    readonly store: DeliveryStore;
    readonly releasePlanPath?: string;
    readonly sourceRoot?: string;
    readonly environment?: Readonly<Record<string, string | undefined>>;
    readonly progress?: ProgressSink;
}

export type { PlannedImmutableCandidate } from './immutable-candidate';

export type AdvisoryPointerState =
    | {
          readonly exists: false;
          readonly etag?: never;
          readonly beforeReleaseId?: never;
          readonly activationNeeded: true;
      }
    | {
          readonly exists: true;
          /**
           * Opaque plan-time identity used only to detect pointer drift. It is
           * never reused as the final activation CAS expectation.
           */
          readonly etag: string;
          readonly beforeReleaseId: string;
          readonly activationNeeded: boolean;
      };

export interface PublicationPlan {
    readonly preparedRelease: PreparedRelease;
    readonly encodingIndex: ImmutableCreateRequest;
    readonly objects: readonly PlannedImmutableCandidate[];
    readonly manifest: PlannedImmutableCandidate;
    /**
     * A planning observation only. It retains the opaque ETag solely as drift
     * identity and excludes raw bytes; publication must obtain a separate fresh
     * snapshot and must never use this ETag as its final CAS expectation.
     */
    readonly advisoryPointer: AdvisoryPointerState;
    readonly report: PublisherReportV1;
}

function compareText(left: string, right: string): number {
    return left < right ? -1 : left > right ? 1 : 0;
}

function includedEntries(
    entries: readonly StoryAssetReleasePlanEntryV1[]
): Extract<StoryAssetReleasePlanEntryV1, { disposition: 'included' }>[] {
    return entries.filter(
        (
            entry
        ): entry is Extract<
            StoryAssetReleasePlanEntryV1,
            { disposition: 'included' }
        > => entry.disposition === 'included'
    );
}

function inputActions(
    entries: readonly StoryAssetReleasePlanEntryV1[]
): PublisherActionV1[] {
    return [...entries]
        .sort((left, right) =>
            compareText(
                qualifyAssetIdentity(left.identity),
                qualifyAssetIdentity(right.identity)
            )
        )
        .map(entry => ({
            stage: 'input',
            kind: entry.disposition === 'included' ? 'include' : 'omit',
            identity: qualifyAssetIdentity(entry.identity),
        }));
}

function uniqueVariants(encodedAssets: readonly EncodedAsset[]): Array<{
    variant: EncodedVariant;
    identity: string;
}> {
    const byKey = new Map<
        string,
        { variant: EncodedVariant; identity: string }
    >();
    for (const asset of encodedAssets) {
        const identity = qualifyAssetIdentity(asset.identity);
        for (const variant of asset.variants) {
            const current = byKey.get(variant.path);
            if (
                current === undefined ||
                compareText(identity, current.identity) < 0
            ) {
                byKey.set(variant.path, { variant, identity });
            }
        }
    }
    return [...byKey.values()].sort((left, right) =>
        compareText(left.variant.path, right.variant.path)
    );
}

async function inspectActivePointer(
    store: DeliveryStore,
    storyId: string,
    target: PublicationTarget
): Promise<{ pointer: ActiveReleasePointerV1; etag: string } | undefined> {
    const key = getCurrentPointerPath(storyId, target);
    let snapshot: PointerSnapshot;
    try {
        snapshot = await store.inspectPointer(key);
    } catch {
        throw new PublisherError('storage', 'Unable to read advisory pointer', {
            cause: { classification: 'delivery-store-pointer-read-failure' },
            context: { key },
        });
    }
    if (!snapshot.exists) return;
    if (
        snapshot.contentType !== JSON_CONTENT_TYPE ||
        snapshot.cacheControl !== POINTER_CACHE_CONTROL
    ) {
        throw new PublisherError(
            'integrity',
            'Advisory pointer has conflicting required metadata',
            { context: { key } }
        );
    }
    let pointer;
    try {
        pointer = parseActiveReleasePointer(
            JSON.parse(textDecoder.decode(snapshot.bytes)),
            target,
            storyId
        );
    } catch (cause) {
        throw new PublisherError('integrity', 'Advisory pointer is invalid', {
            cause,
            context: { key },
        });
    }
    return { pointer, etag: snapshot.etag };
}

function advisoryPointerState(
    observed: Awaited<ReturnType<typeof inspectActivePointer>>,
    preparedRelease: PreparedRelease
): AdvisoryPointerState {
    if (!observed) return { exists: false, activationNeeded: true };
    const { pointer, etag } = observed;
    const key = getCurrentPointerPath(
        preparedRelease.storyId,
        preparedRelease.target
    );
    if (pointer.releaseId === preparedRelease.releaseId) {
        try {
            validatePointerManifestPair(
                pointer,
                preparedRelease.manifest,
                preparedRelease.manifestSha256
            );
        } catch (cause) {
            throw new PublisherError(
                'integrity',
                'Advisory pointer conflicts with candidate manifest',
                { cause, context: { key } }
            );
        }
    }
    return {
        exists: true,
        etag,
        beforeReleaseId: pointer.releaseId,
        activationNeeded: pointer.releaseId !== preparedRelease.releaseId,
    };
}

function progress(
    sink: ProgressSink | undefined,
    event: Parameters<ProgressSink>[0]
): void {
    sink?.(event);
}

export async function buildPublicationPlan(
    options: BuildPublicationPlanOptions
): Promise<PublicationPlan> {
    progress(options.progress, {
        stage: 'input',
        completed: 0,
        total: 2,
        message: 'loading publication inputs',
    });
    const catalog = await discoverAuthoringCatalog(
        options.repositoryRoot,
        options.storyId
    );
    progress(options.progress, {
        stage: 'input',
        completed: 1,
        total: 2,
        message: 'loaded authoring catalog',
    });
    const selectedSourceRoot = await resolveSourceRoot({
        repositoryRoot: options.repositoryRoot,
        ...(options.sourceRoot === undefined
            ? {}
            : { explicitPath: options.sourceRoot }),
        environment: options.environment ?? process.env,
    });
    // An explicit plan is only for fixtures that publish a chosen subset;
    // a story publish takes whatever art is in the source root.
    const releasePlan =
        options.releasePlanPath === undefined
            ? await deriveReleasePlan(catalog, selectedSourceRoot)
            : await loadReleasePlan(options.releasePlanPath);
    progress(options.progress, {
        stage: 'input',
        completed: 2,
        total: 2,
        message: 'loaded release plan',
    });

    const included = includedEntries(releasePlan.entries);
    const resolved = await resolveIncludedSources({
        sourceRoot: selectedSourceRoot,
        includedEntries: included,
    });
    progress(options.progress, {
        stage: 'source',
        completed: resolved.sources.length,
        total: included.length,
        message: 'resolved included sources',
    });

    const coverage = validatePublisherCoverage({
        catalog,
        plan: releasePlan,
        target: options.target,
        availableSourcePaths: resolved.availableSourcePaths,
    });
    const catalogByIdentity = new Map(
        catalog.assets.map(asset => [
            qualifyAssetIdentity(asset.identity),
            asset,
        ])
    );
    const planByIdentity = new Map(
        included.map(entry => [qualifyAssetIdentity(entry.identity), entry])
    );
    const sourceWarnings = [];
    // A derived plan silently drops art that is not in the source root, so
    // say how much was dropped: publishing from the wrong root must be visible.
    if (options.releasePlanPath === undefined) {
        for (const entry of releasePlan.entries) {
            if (entry.disposition !== 'omitted') continue;
            sourceWarnings.push({
                code: 'coverage/no-artwork',
                stage: 'coverage',
                message: `Referenced ${entry.identity.type} has no artwork and is omitted`,
                assetType: entry.identity.type,
            });
        }
    }
    for (const source of resolved.sources) {
        sourceWarnings.push(...evaluateSourceDiagnostics(source));
    }
    const cacheSnapshot = await inspectActivePointer(
        options.store,
        options.storyId,
        options.target
    );
    const fingerprint = getEncoderFingerprint();
    const inputs = hashEncodingInputs(resolved.sources, fingerprint);
    const live =
        cacheSnapshot &&
        (await loadReusableEntries(
            options.store,
            options.target,
            cacheSnapshot.pointer,
            inputs
        ));
    const inspected = new Set<EncodedVariant>();
    let completed = 0;
    // Results keep the source order, so the manifest and release id do not
    // depend on which encode finishes first.
    const encodedAssets: EncodedAsset[] = await mapConcurrent(
        resolved.sources,
        ENCODE_CONCURRENCY,
        async source => {
            const identity = qualifyAssetIdentity(source.identity);
            const authoring = catalogByIdentity.get(identity);
            const planned = planByIdentity.get(identity);
            const fields = {
                identity: source.identity,
                sourcePath: source.sourcePath,
                ...(authoring?.section === undefined
                    ? {}
                    : { authoringSection: authoring.section }),
                ...(planned?.section === undefined
                    ? {}
                    : { planSection: planned.section }),
            };
            const entry = live?.get(identity);
            const reused =
                entry &&
                (await readVerifiedEncoding(
                    options.store,
                    entry,
                    fields,
                    source.metadata.hasAlpha
                ));
            const encoded =
                reused ??
                (await encodeAsset({ ...fields, bytes: source.bytes }));
            // These exact bytes have already passed both destination checks.
            if (reused) {
                for (const variant of reused.variants) inspected.add(variant);
            }
            completed += 1;
            progress(options.progress, {
                stage: reused ? 'reuse' : 'encode',
                completed,
                total: resolved.sources.length,
                message: `${reused ? 'reused' : 'encoded'} ${identity}`,
            });
            return encoded;
        }
    );

    const preparedRelease = buildPreparedRelease({
        storyId: options.storyId,
        target: options.target,
        releasePlan,
        encodedAssets,
        coverage,
    });
    const variants = uniqueVariants(encodedAssets);
    const objects: PlannedImmutableCandidate[] = [];
    for (const [index, { variant, identity }] of variants.entries()) {
        const candidate = {
            kind: 'object' as const,
            key: variant.path,
            bytes: variant.bytes,
            contentType: variant.contentType,
            cacheControl: IMMUTABLE_CACHE_CONTROL,
            identity,
        };
        objects.push(
            inspected.has(variant)
                ? { ...candidate, status: 'reuse' }
                : await inspectImmutableCandidate(options.store, candidate)
        );
        progress(options.progress, {
            stage: 'inspect',
            completed: index + 1,
            total: variants.length + 1,
            message: `inspected ${identity}`,
        });
    }

    const manifest = await inspectImmutableCandidate(options.store, {
        kind: 'manifest',
        key: getReleaseManifestPath(
            options.storyId,
            preparedRelease.releaseId,
            options.target
        ),
        bytes: preparedRelease.manifestBytes,
        contentType: JSON_CONTENT_TYPE,
        cacheControl: IMMUTABLE_CACHE_CONTROL,
    });
    progress(options.progress, {
        stage: 'inspect',
        completed: variants.length + 1,
        total: variants.length + 1,
        message: 'inspected release manifest',
    });
    // Encoding can take minutes. Start drift detection at the end of planning,
    // independently of the earlier snapshot used to look up cached variants.
    const advisoryPointer = advisoryPointerState(
        await inspectActivePointer(
            options.store,
            options.storyId,
            options.target
        ),
        preparedRelease
    );

    const actions: PublisherActionV1[] = [
        ...inputActions(releasePlan.entries),
        ...objects.map(candidate => ({
            stage: 'object-inspection',
            kind:
                candidate.status === 'create'
                    ? ('create-object' as const)
                    : ('reuse-object' as const),
            ...(candidate.identity === undefined
                ? {}
                : { identity: candidate.identity }),
            key: candidate.key,
        })),
        {
            stage: 'manifest',
            kind:
                manifest.status === 'create'
                    ? 'create-manifest'
                    : 'reuse-manifest',
            key: manifest.key,
        },
        advisoryPointer.activationNeeded
            ? {
                  stage: 'activation',
                  kind: 'write-pointer',
                  key: getCurrentPointerPath(options.storyId, options.target),
              }
            : { stage: 'activation', kind: 'no-op' },
    ];
    const immutableChange =
        objects.some(candidate => candidate.status === 'create') ||
        manifest.status === 'create';
    const warnings = normalizeReportDiagnostics(sourceWarnings);
    const report: PublisherReportV1 = {
        schemaVersion: 1,
        command: 'plan',
        status:
            immutableChange || advisoryPointer.activationNeeded
                ? 'success'
                : 'no-op',
        storyId: options.storyId,
        target: options.target,
        releaseId: preparedRelease.releaseId,
        manifestSha256: preparedRelease.manifestSha256,
        encoderFingerprint: fingerprint,
        coverage,
        counts: {
            included: coverage.totals.included,
            omitted: coverage.totals.omitted,
            objectsCreated: objects.filter(
                candidate => candidate.status === 'create'
            ).length,
            objectsReused: objects.filter(
                candidate => candidate.status === 'reuse'
            ).length,
            manifestsCreated: manifest.status === 'create' ? 1 : 0,
            manifestsReused: manifest.status === 'reuse' ? 1 : 0,
            pointersWritten: 0,
        },
        actions,
        warnings,
        errors: [],
        pointer: {
            ...(advisoryPointer.beforeReleaseId === undefined
                ? {}
                : {
                      beforeReleaseId: advisoryPointer.beforeReleaseId,
                  }),
            afterReleaseId: preparedRelease.releaseId,
            changed: advisoryPointer.activationNeeded,
        },
    };
    return {
        preparedRelease,
        encodingIndex: buildEncodingIndex(
            preparedRelease.manifestSha256,
            inputs
        ),
        objects,
        manifest,
        advisoryPointer,
        report,
    };
}
