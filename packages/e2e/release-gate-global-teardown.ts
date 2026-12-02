import {
    markReleaseGateTeardownStarted,
    removeReleaseGateStorageStateDir,
} from './release-gate-automation';

export default async function releaseGateGlobalTeardown(): Promise<void> {
    // The storage state holds the Vercel bypass cookie — credential material
    // that must not outlive the run on a shared runner. force:true tolerates
    // a setup that never wrote it (no secret configured, or setup failed).
    // Mark teardown first: a setup whose bootstrap request is still in
    // flight must not write or publish state after this removal.
    markReleaseGateTeardownStarted();
    removeReleaseGateStorageStateDir();
}
