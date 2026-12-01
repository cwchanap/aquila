// @ts-check

import path from 'path';
import { fileURLToPath } from 'url';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';

import svelte from '@astrojs/svelte';
import vercel from '@astrojs/vercel';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workspaceRoot = path.resolve(__dirname, '../..').replaceAll('\\', '/');

function normalizeModuleId(moduleId) {
  return moduleId.replaceAll('\\', '/').replaceAll(`${workspaceRoot}/`, '');
}

function storyChunkModulesPlugin() {
  return {
    name: 'aquila:story-chunk-modules',
    apply: 'build',
    generateBundle(_options, bundle) {
      // `this.environment` is the per-environment plugin context Vite exposes
      // on non-global hooks; `consumer` is 'client' only for the browser
      // bundle, replacing the old shared-config `!config.build.ssr` flag.
      if (this.environment.config.consumer !== 'client') return;

      const chunks = Object.values(bundle)
        .filter(output => output.type === 'chunk')
        .sort((left, right) => left.fileName.localeCompare(right.fileName))
        .map(chunk => [
          chunk.fileName,
          Object.keys(chunk.modules).map(normalizeModuleId).sort(),
        ]);

      this.emitFile({
        type: 'asset',
        fileName: '.vite/story-chunk-modules.json',
        source: `${JSON.stringify(
          { schemaVersion: 1, chunks: Object.fromEntries(chunks) },
          null,
          2
        )}\n`,
      });
    },
  };
}

// https://astro.build/config
export default defineConfig({
  output: 'server',
  adapter: vercel({}),
  i18n: {
    locales: ['en', 'zh', 'ja'],
    defaultLocale: 'en',
    routing: 'manual',
  },
  vite: {
    build: { manifest: true },
    ssr: {
      // better-auth 1.7+ requires zod v4, pinned at the repo root. Keep it
      // external so the function loads it from node_modules, which is what
      // scripts/assert-auth-bundle.ts verifies after the build.
      external: ['better-auth'],
    },
    plugins: [tailwindcss(), storyChunkModulesPlugin()],
    resolve: {
      alias: {
        '@aquila/stories': path.resolve(
          __dirname,
          '../../packages/stories/src'
        ),
      },
    },
  },

  integrations: [svelte()],
});
