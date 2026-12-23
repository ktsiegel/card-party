import { defineConfig } from 'vite';

export default defineConfig({
  // Loopback only: the dev server must not be reachable from the network.
  server: { host: '127.0.0.1' },
  preview: { host: '127.0.0.1' },
  build: {
    // Three.js's WebGPU build is one large chunk, above Vite's 500 kB default.
    chunkSizeWarningLimit: 1000,
    rolldownOptions: { input: ['index.html', 'look.html'] },
  },
});
