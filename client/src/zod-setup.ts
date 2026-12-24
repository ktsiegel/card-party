// Must run before the first schemas are made, as zod then tries `new Function` once, and the site's
// Content-Security-Policy reports that. So main.ts imports it first, and messages.ts too, as Vite could otherwise put
// it in a later file than the schemas.
import * as z from 'zod';

z.config({ jitless: true });
