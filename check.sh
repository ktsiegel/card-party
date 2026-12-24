#!/bin/bash
# Run this before every merge, with the latest main merged in. It checks the last commit's copy of
# hanabi-live, and the client and server as they are in this folder.
set -euo pipefail
cd "$(dirname "$0")"
test "$(git rev-parse HEAD:vendor/hanabi-live)" = e2893bcac9f6d4032b02b4a85f234656126a8208 &&
  test -z "$(git status --porcelain vendor/hanabi-live)" ||
  { echo "vendor/hanabi-live must not be edited. See vendor/README.md."; exit 1; }
(cd client && npm ci && npm run typecheck && npm test && npm run build)
(cd server && cargo test --locked -p hanabi-server -p hanabi-engine -p hanabi-protocol)
echo "All checks passed"
