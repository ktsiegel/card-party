# Credits and licenses

Copyright (C) 2026 the Hanabi 3D contributors.

This program is free software under the GNU General Public License, version 3
only (GPL-3.0-only). It comes with no warranty. The full text is in `LICENSE`.

This is an unofficial fan project. It is not affiliated with or endorsed by the
designer or publishers of the card game Hanabi, or by hanabi-live.

## Copied code

`vendor/hanabi-live/` is an unmodified copy of part of
[hanabi-live](https://github.com/Hanabi-Live/hanabi-live), by the Hanabi Live
contributors. `vendor/README.md` records the exact version.

| Part | License | Text |
| --- | --- | --- |
| Everything except the parts below | GPL-3.0-only | `vendor/hanabi-live/LICENSE` |
| `server/protocol/` | MIT | `vendor/hanabi-live/server/protocol/LICENSE` |
| Data from Go, by the Go Authors: `server/engine/src/goRandom.json` | BSD-3-Clause | `vendor/hanabi-live/server/engine/src/goRandom.LICENSE` |

## npm packages

The built game includes npm packages such as Three.js (MIT). Every build lists
them with their license texts in `licenses.txt`, at the top level of the site.
`client/package-lock.json` pins their exact versions, and `npm ci` downloads them.
