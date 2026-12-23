#!/usr/bin/env bash
# Checks that vendor/hanabi-live/ is identical to the upstream commit in
# hanabi-live.source: contents, file modes, symlinks, and no missing or extra
# files. Checks the files on disk and the files in Git's index. Downloads only
# Git's commit history and file listing, and runs no upstream code.
set -euo pipefail
export LC_ALL=C

# Files in vendor/ can make Git treat it as a repository and run commands from a
# planted config. So run Git from the repo root, where the real .git comes first,
# and tell Git to ignore such repositories. Before that, drop variables such as
# GIT_DIR that a Git hook sets.
cd "$(dirname "${BASH_SOURCE[0]}")/.."
git_vars=$(git -c safe.bareRepository=explicit rev-parse --local-env-vars)
unset $git_vars
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.bareRepository GIT_CONFIG_VALUE_0=explicit

copy=vendor/hanabi-live
record=$copy.source
url=$(awk '$1 == "source" { print $2 }' "$record")
commit=$(awk '$1 == "commit" { print $2 }' "$record")
[[ $url == https://github.com/Hanabi-Live/hanabi-live && $commit =~ ^[0-9a-f]{40}$ ]] ||
  { echo "$record needs the official URL and a full commit hash" >&2; exit 2; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Every listing has lines of "<mode> <object hash><TAB><path>".
# The user's Git config is ignored here because it can redirect URLs.
upstream() { # <repo> <git arguments>
  local repo=$tmp/$1
  shift
  GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_ALLOW_PROTOCOL=https \
    git --git-dir="$repo" -c core.quotePath=false "$@"
}
git init -q --bare --template= "$tmp/history"
git init -q --bare --template= "$tmp/tree"

# GitHub also serves commits that exist only in forks from this URL, so the
# commit must be in the history of the official main branch.
upstream history fetch -q --no-tags --filter=tree:0 "$url" refs/heads/main:refs/heads/main
upstream history merge-base --is-ancestor "$commit" refs/heads/main 2> /dev/null ||
  { echo "FAIL: $commit is not in the history of upstream main" >&2; exit 1; }

upstream tree fetch -q --no-tags --depth 1 --filter=blob:none "$url" "$commit"
: > "$tmp/expected"
while read -r key path; do
  [[ $key == path ]] || continue
  upstream tree ls-tree -r "$commit" -- "$path" > "$tmp/entries"
  [[ -s $tmp/entries ]] || { echo "not in the upstream commit: $path" >&2; exit 2; }
  sed -E 's/^([0-9]+) [a-z]+ /\1 /' "$tmp/entries" >> "$tmp/expected"
done < "$record"
[[ -s $tmp/expected ]] || { echo "$record has no path lines" >&2; exit 2; }

git -c core.quotePath=false ls-files -s -- "$copy" |
  sed -E "s|^([0-9]+ [0-9a-f]+) [0-9]	$copy/|\1	|" > "$tmp/index"

status=0
find "$copy" ! -type d -print0 > "$tmp/files"
while IFS= read -r -d '' file; do
  if [[ $file == *[$'\t\n']* ]]; then
    printf 'disk: unsupported file name %q\n' "$file" >&2
    status=1
    continue
  fi
  if [[ -L $file ]]; then
    mode=120000 hash=$(readlink -n "$file" | git hash-object --stdin)
  elif [[ -f $file ]]; then
    mode=100644 hash=$(git hash-object --no-filters -- "$file")
    [[ -z $(find "$file" -perm -100) ]] || mode=100755
  else
    mode=special hash=none
  fi
  printf '%s %s\t%s\n' "$mode" "$hash" "${file#"$copy"/}"
done < "$tmp/files" > "$tmp/disk"

compare() { # <name> <listing>
  awk -F '\t' -v name="$1" '
    NR == FNR { want[$2] = $1; next }
    { seen[$2] = 1 }
    !($2 in want) { print name ": extra    " $2; bad = 1; next }
    $1 != want[$2] {
      split($1, a, " "); split(want[$2], b, " "); bad = 1
      if (a[1] != b[1]) print name ": mode     " $2 " (" a[1] ", expected " b[1] ")"
      if (a[2] != b[2]) print name ": changed  " $2
    }
    END {
      for (p in want) if (!(p in seen)) { print name ": missing  " p; bad = 1 }
      exit bad
    }' "$tmp/expected" "$2"
}
compare disk "$tmp/disk" || status=1
compare index "$tmp/index" || status=1
if ((status)); then
  echo "FAIL: $copy differs from $commit" >&2
else
  echo "OK: $(wc -l < "$tmp/expected" | tr -d ' ') files match $commit"
fi
exit "$status"
