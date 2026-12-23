import { defineConfig } from 'vitest/config';

const rules = decodeURI(new URL('../vendor/hanabi-live/packages/game', import.meta.url).pathname);

export default defineConfig({
  // Also applies to the rules, whose own tsconfig.json extends an npm package we don't install.
  tsconfig: 'tsconfig.json',
  resolve: {
    alias: { '@hanabi-live/game': `${rules}/src/index.ts` },
    // The rules are outside this folder, so Vite must look up their npm libraries from here.
    dedupe: ['complete-common', 'immer', 'zod'],
  },
  // Loopback only: the dev server must not be reachable from the network.
  server: { host: '127.0.0.1', fs: { allow: ['.', `${rules}/src`] } },
  preview: { host: '127.0.0.1' },
  build: {
    // Three.js's WebGPU build is one large chunk, above Vite's 500 kB default.
    chunkSizeWarningLimit: 1000,
    rolldownOptions: { input: ['index.html', 'look.html'] },
  },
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
