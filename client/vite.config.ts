import { defineConfig } from 'vite';

export default defineConfig({
  // Loopback only: the dev server must not be reachable from the network.
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
  // Three.js's WebGPU build is one large chunk, above Vite's 500 kB default.
  // The license file holds the notices of bundled npm packages, which minifying removes.
  build: { chunkSizeWarningLimit: 1000, license: { fileName: 'licenses.txt' } },
});
