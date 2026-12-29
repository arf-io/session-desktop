#!/usr/bin/env bash
# lint.sh DIFF : the form and the rules of the code, for the files that a diff changes. It changes nothing.
set -euo pipefail
cd "$(dirname "$0")/.."
. ci/env.sh
files=()
while IFS= read -r f; do
  if [ -f "$f" ]; then files+=("$f"); fi
done < <(sed -n 's|^+++ b/||p' "$1" | grep -E '\.(css|js|mjs|json|scss|ts|tsx)$' || true)
echo "${#files[@]} files"
[ "${#files[@]}" -gt 0 ] || exit 0
rc=0
pnpm exec prettier --check --ignore-unknown "${files[@]}" || rc=1
code=()
for f in "${files[@]}"; do case $f in *.js | *.ts | *.tsx) code+=("$f") ;; esac; done
[ "${#code[@]}" -eq 0 ] || pnpm exec eslint "${code[@]}" || rc=1
exit $rc
