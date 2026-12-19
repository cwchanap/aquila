import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const workflow = (name: string) =>
    readFileSync(
        fileURLToPath(
            new URL(`../../../../.github/workflows/${name}`, import.meta.url)
        ),
        'utf8'
    );

describe('read-only workflow dispatch modes', () => {
    const mediaSync = workflow('media-sync.yml');

    it('maps Media Sync dry_run to the existing CLI --dry-run flag', () => {
        expect(mediaSync).toContain('dry_run:');
        expect(mediaSync).toContain('default: true');
        expect(mediaSync).toContain('args+=(--dry-run)');
        expect(mediaSync).toContain(
            'bun --filter @aquila/infra-cloudflare media:sync "${args[@]}"'
        );
        expect(mediaSync).toContain('voice:check');
    });

    it('validates same-repo pull requests without publishing them', () => {
        expect(mediaSync).toContain('pull_request:');
        expect(mediaSync).toContain('validate_only=true');
        expect(mediaSync).toContain('media:sync --validate-only');
        expect(mediaSync).not.toContain('VALIDATE_ONLY');
        expect(mediaSync).toContain(
            "if: steps.mode.outputs.validate_only != 'true' && steps.mode.outputs.check_only != 'true'"
        );
        expect(mediaSync).toContain(
            'github.event.pull_request.head.repo.full_name == github.repository'
        );
        expect(mediaSync).toContain('github.event.pull_request.draft == false');
    });

    it('refuses a manually dispatched production upload outside main', () => {
        expect(mediaSync).toContain('Refuse production writes outside main');
        expect(mediaSync).toContain("github.event.inputs.dry_run == 'false'");
        expect(mediaSync).toContain("github.ref != 'refs/heads/main'");
    });

    const visualRelease = workflow('visual-release.yml');

    it('offers a plan action that runs the existing plan command', () => {
        expect(visualRelease).toContain('options: [publish, rollback, plan]');
        expect(visualRelease).toContain("if: inputs.action == 'plan'");
        expect(visualRelease).toContain('args=(plan --story "$STORY"');
        expect(visualRelease).toContain('> .tmp/report.json');
    });

    it('gates every write and live verification path by action', () => {
        // Only the four DVC hydration steps skip a rollback; no write path may.
        expect(
            visualRelease.match(/if: inputs\.action != 'rollback'/g)
        ).toHaveLength(4);
        expect(visualRelease).toContain(
            "if: (github.event_name == 'push' || inputs.action == 'publish') && env.MEDIA == 'visual'"
        );
        expect(visualRelease).toContain(
            "if: (github.event_name == 'push' || inputs.action == 'publish') && env.MEDIA == 'audio'"
        );
        expect(visualRelease).toContain("if: inputs.action == 'rollback'");
        expect(visualRelease).toContain("if: inputs.action != 'plan'");
        expect(visualRelease).toContain('if [[ "$ACTION" == "plan" ]]');
    });
});
