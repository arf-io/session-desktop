#!/usr/bin/env bash
# Packages with their native code, the types, and the build that the tests and the packages use.
set -euo pipefail
cd "$(dirname "$0")/.."
. ci/env.sh
node -v
pnpm install --frozen-lockfile --reporter=append-only
# pnpm takes what it has compiled before, and that can be for the macOS of that day: then it is compiled anew
libsession=node_modules/libsession_util_nodejs
if [ "$(uname)" = Darwin ] &&
  [ "$(node -p "require('./build/oldestMacos').tooNewFor('$libsession/build/Release', process.env.MACOSX_DEPLOYMENT_TARGET).length")" != 0 ]; then
  rm -rf node_modules/libsession_util_nodejs/build
  pnpm rebuild libsession_util_nodejs
fi
pnpm build:setup
# as `pnpm build-ts-prod`, but both steps keep the way back to the TypeScript, which the coverage needs
pnpm exec tsc --sourceMap --inlineSources
pnpm exec babel dist --out-dir app --extensions .js --source-maps true
pnpm build-deps
pnpm test-copy
