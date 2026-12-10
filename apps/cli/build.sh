#!/bin/sh
# Builds the renkei command for every platform it is offered for, into the
# folder given (default: dist). The web app serves what it finds there
# (apps/web/lib/cli/downloads.ts lists the same names); the web image's
# build runs this.
#
#   sh build.sh [out-dir] [version]
set -eu

cd "$(dirname "$0")"
out="${1:-dist}"
version="${2:-dev}"
mkdir -p "$out"

for target in linux/amd64 linux/arm64 darwin/amd64 darwin/arm64 windows/amd64 windows/arm64; do
  os="${target%/*}"
  arch="${target#*/}"
  name="renkei-$os-$arch"
  [ "$os" = windows ] && name="$name.exe"
  # No cgo: one static file per platform, built from any machine.
  CGO_ENABLED=0 GOOS="$os" GOARCH="$arch" \
    go build -trimpath -ldflags "-s -w -X main.version=$version" -o "$out/$name" ./cmd/renkei
  echo "built $out/$name"
done

# What the server tells a running command about the builds beside it
# (apps/web/lib/cli/downloads.ts, `GET /api/cli/version`): the version
# they are, and each file's SHA-256, which `renkei update` checks before
# it replaces itself.
echo "$version" > "$out/version"
(
  cd "$out"
  for file in renkei-*; do
    if command -v sha256sum >/dev/null 2>&1; then
      sha256sum "$file"
    else
      shasum -a 256 "$file"
    fi
  done
) > "$out/SHA256SUMS"
echo "wrote $out/version and $out/SHA256SUMS"
