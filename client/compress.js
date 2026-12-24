// Compresses the built code as far as Brotli goes, which takes too long to do for each request. The server sends these
// files instead. `npm run build` runs this.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';

const assets = join(import.meta.dirname, 'dist/assets');
for (const name of readdirSync(assets)) {
  if (/\.(js|css)$/.test(name)) writeFileSync(join(assets, `${name}.br`), brotliCompressSync(readFileSync(join(assets, name))));
}
