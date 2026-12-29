# shellcheck shell=bash
# Read by the other scripts here: node and pnpm in the versions that .nvmrc and package.json name, kept in
# a folder of their own, and nothing of the person whose machine this is.
CI_TOOLS=${CI_TOOLS:-$HOME/.cache/session-but-better-ci}
mkdir -p "$CI_TOOLS"
want=$(cat .nvmrc)
if [ "$(node -v)" != "v$want" ]; then
  [ -x "$CI_TOOLS/node-$want/node_modules/.bin/node" ] ||
    npm install --silent --no-fund --no-audit --prefix "$CI_TOOLS/node-$want" "node@$want"
  PATH=$CI_TOOLS/node-$want/node_modules/.bin:$PATH
fi
pnpm=$(node -p 'require("./package.json").packageManager.split("@")[1]')
[ -x "$CI_TOOLS/pnpm-$pnpm/node_modules/.bin/pnpm" ] ||
  npm install --silent --no-fund --no-audit --prefix "$CI_TOOLS/pnpm-$pnpm" "pnpm@$pnpm"
PATH=$CI_TOOLS/pnpm-$pnpm/node_modules/.bin:$PATH
# On a Mac what is compiled here must run on the oldest macOS that the package promises, not only on this one.
if [ "$(uname)" = Darwin ]; then
  MACOSX_DEPLOYMENT_TARGET=$(node -p 'require("./package.json").build.mac.minimumSystemVersion')
  export MACOSX_DEPLOYMENT_TARGET
fi
export PATH CI=1 HUSKY=0 NODE_OPTIONS=${NODE_OPTIONS:---max-old-space-size=6144}
export npm_config_store_dir=$CI_TOOLS/pnpm-store
