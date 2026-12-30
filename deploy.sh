#!/bin/bash
# Puts the last commit online: ./deploy.sh <app name>
set -euo pipefail
app=${1:?"Usage: ./deploy.sh <app name>"}
cd "$(dirname "$0")"
folder=$(mktemp -d)
trap 'rm -rf "$folder"' EXIT
git archive HEAD | tar -x -C "$folder"
# By default, Fly.io can start a second machine, which costs more and has its own disk.
flyctl deploy "$folder" --app "$app" --ha=false \
  --env "HANABI_ORIGIN=https://$app.fly.dev,https://cardparty.ktsiegel.com,https://hanabi.ktsiegel.com" \
  --env "HANABI_VERSION=$(git rev-parse --short HEAD)"
