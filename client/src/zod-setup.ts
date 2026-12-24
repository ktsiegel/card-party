// messages.ts imports this first, as zod tries `new Function` once when the first schemas are made, and the
// site's Content-Security-Policy reports that.
import * as z from 'zod';

z.config({ jitless: true });
