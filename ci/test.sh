#!/usr/bin/env bash
# test.sh DIFF [PART...] : after build.sh. The tests of the named parts of parts.json (without a name: of all),
# compiled as the program ships, in a home of their own and, where the system allows it, without a network.
# Then at least 70 % of the lines that DIFF changes must have run. With named parts the figure is only told.
set -euo pipefail
cd "$(dirname "$0")/.."
. ci/env.sh
diff=$1
shift
C8=$CI_TOOLS/c8-10
[ -x "$C8/node_modules/.bin/c8" ] || npm install --silent --no-fund --no-audit --prefix "$C8" c8@10
node --test ci/*.test.mjs
tests=$(node ci/parts.mjs "$@")
home=$(mktemp -d)
offline=()
if unshare -rn true 2>/dev/null; then offline=(unshare -rn); fi
echo "network: ${offline[*]:-not cut off, the system does not allow it}"
# The tests only ask for Electron's name. Without this its package downloads it when it is first asked, or fails.
rc=0
# shellcheck disable=SC2086 # one word for each file
ELECTRON_OVERRIDE_DIST_PATH=/nowhere HOME=$home IS_UNIT_TEST=1 "${offline[@]}" "$C8/node_modules/.bin/c8" --clean -r json -o coverage \
  --exclude 'app/ts/test/**' --exclude 'ts/test/**' \
  node node_modules/mocha/bin/mocha.js --no-config --exit --timeout 20000 --reporter dot \
  --require jsdom-global/register --require app/ts/test/test-utils/setup.js $tests || rc=$?
node ci/changed-lines.mjs "$diff" coverage/coverage-final.json "$([ $# -eq 0 ] && echo 70 || echo 0)" || rc=1
exit $rc
