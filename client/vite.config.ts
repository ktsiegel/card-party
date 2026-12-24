import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const packages = decodeURI(new URL('../vendor/hanabi-live/packages', import.meta.url).pathname);
const rules = `${packages}/game`;

/** Has the browser fetch the 3D table together with the code that asks for it, instead of after that has run. */
function preloadTable(): Plugin {
  let base = '/';
  return {
    name: 'preload-table',
    apply: 'build',
    configResolved: (config) => void ({ base } = config),
    transformIndexHtml: {
      order: 'post',
      handler(_, { path, bundle }) {
        if (path !== '/index.html') return;
        const table = Object.values(bundle!).find((file) => file.type === 'chunk' && file.facadeModuleId?.endsWith('/src/table.ts'));
        if (!table) throw new Error('The build has no file of its own for the table.');
        return [{ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: `${base}${table.fileName}` }, injectTo: 'head' }];
      },
    },
  };
}

export default defineConfig({
  plugins: [preloadTable()],
  // Also applies to the rules, whose own tsconfig.json extends an npm package we don't install.
  tsconfig: 'tsconfig.json',
  resolve: {
    alias: { '@hanabi-live/game': `${rules}/src/index.ts` },
    // The rules are outside this folder, so Vite must look up their npm libraries from here.
    dedupe: ['complete-common', 'immer', 'zod'],
  },
  // Loopback only: the dev server must not be reachable from the network.
  server: {
    host: '127.0.0.1',
    fs: { allow: ['.', `${rules}/src`, `${packages}/data/src/json`] },
    // The game server, if it runs. README.md says how.
    proxy: { '/socket': { target: 'ws://127.0.0.1:8080', ws: true }, '/feedback/entries': 'http://127.0.0.1:8080' },
  },
  preview: { host: '127.0.0.1' },
  // Three.js's WebGPU build and the rules are one large chunk, above Vite's 500 kB default.
  build: { chunkSizeWarningLimit: 1200, rolldownOptions: { input: ['index.html', 'feedback.html'] } },
  test: {
    projects: [
      { extends: true, test: { name: 'client', include: ['src/**/*.test.ts'] } },
      {
        extends: true,
        test: {
          name: 'rules',
          dir: rules,
          alias: { 'bun:test': 'vitest' },
          // Adds the variants that the tests look up, as upstream's test runner does.
          setupFiles: `${rules}/test/testVariants.ts`,
        },
      },
    ],
  },
});
