#!/usr/bin/env bash
# pack.sh ARGUMENTS OF electron-builder : makes the packages in release/. It downloads Electron and tools, and a line that breaks,
# or a disk image that the Mac still holds, is tried again, three times in all. Every other fault is red at once.
set -uo pipefail
said=$(mktemp)
trap 'rm -f "$said"' EXIT
for attempt in 1 2 3; do
  rm -rf release
  pnpm build-release "$@" 2>&1 | tee "$said"
  rc=${PIPESTATUS[0]}
  [ "$rc" -ne 0 ] || exit 0
  grep -qE 'ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENETUNREACH|socket hang up|Response code 5[0-9][0-9]|Resource busy' "$said" || exit "$rc"
  echo "pack.sh: attempt $attempt broke off on the way"
  [ "$attempt" -eq 3 ] || sleep "${PACK_PAUSE:-20}"
done
exit "$rc"
