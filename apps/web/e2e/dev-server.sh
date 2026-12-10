#!/usr/bin/env bash
# The browser suite's dev server (playwright.config.ts starts it when none
# is up): `next dev` on the given port, on a dev build directory emptied
# first.
#
# `next dev` keeps what it compiled in .next/dev and picks it up again the
# next time it starts. When files moved, a branch was merged or dependencies
# changed in between, that leftover no longer matches the source, and every
# page reloads in a loop: specs see blank pages and time out on navigation
# after navigation. Starting from nothing costs a first compile of each
# route, which a fresh start pays for most of them anyway.
#
# A dev server of the person's own running in this checkout owns .next/dev
# (its lock names its pid): that one is left alone, and `next dev` then
# says itself that another is running.
set -euo pipefail

port="${1:?usage: e2e/dev-server.sh <port>}"
cd "$(dirname "$0")/.."

lock=.next/dev/lock
owner=""
if [ -f "$lock" ]; then
  owner="$(sed -n 's/.*"pid":\([0-9][0-9]*\).*/\1/p' "$lock")"
fi
if [ -n "$owner" ] && kill -0 "$owner" 2>/dev/null; then
  echo "e2e/dev-server.sh: next dev (pid $owner) is already running here; leaving .next/dev as it is" >&2
else
  rm -rf .next/dev
fi

exec pnpm dev -p "$port"
