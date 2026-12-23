# hanabi-live

`hanabi-live/` is an exact copy of part of https://github.com/Hanabi-Live/hanabi-live
at commit `78562d6461574a9ad02f2c17aea04fbc7a90c44a`.

**Never edit, format, install or build inside it.** CI compares its Git tree hash
with the one recorded in `.github/workflows/vendor.yml`.

License: GPL-3.0-only (`LICENSE`), except `server/protocol`, which is MIT, and
data from Go, which is BSD-3-Clause (`server/engine/src/goRandom.LICENSE`).

`server/src/main.rs` is there only because Cargo rejects `server/Cargo.toml`
without it.

## Updating the copy

1. Clone upstream. Check that the new commit is in the history of its `main`:
   `git merge-base --is-ancestor <commit> origin/main`. GitHub also serves
   commits from forks at the upstream URL.
2. Copy the files, commit them, and compare their Git hashes with upstream. This
   prints nothing if every file matches:
   `git ls-tree -r HEAD:vendor/hanabi-live | grep -vxFf <(git -C <clone> ls-tree -r <commit>)`
3. Review what changed upstream.
4. Record the new commit here and the new tree hash in `vendor.yml`:
   `git rev-parse HEAD:vendor/hanabi-live`.
5. In `client/package.json`, match the versions of `complete-common`, `immer` and
   `zod` to those in upstream's root `package.json`.
