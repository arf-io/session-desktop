#!/usr/bin/env bash
# packages.sh [start] : after build.sh. Makes the deb and the AppImage in release/, unpacks the deb, and starts the
# program in each of them twice (real-start.mjs) and lets each copy an earlier account (copy-offer.mjs), on a system that holds only what the deb names as needed. With "start" the
# packages that lie there are taken. With OFTEN=20 each is only started, 20 times (start-often.mjs). With ENDS=1 besides, the deb's program is asked to end while it starts, that many times (end-often.mjs). With ONLY=copy only the copy is tried, with ONLY=share only the shared mode (share.mjs), with ONLY=order only the published programs before and after ours (order.mjs). Pictures, logs and check sums lie in release/ afterwards. Nothing is published.
set -euo pipefail
cd "$(dirname "$0")/.."
. ci/env.sh
if [ "${1:-}" != start ]; then
  rm -rf release
  pnpm build-release --linux deb AppImage
fi
rm -rf release/unpacked release/seen release/system release/system.apt release/screen release/screen.apt release/screen.file release/sharing release/sharing.apt release/as-session release/published
mkdir -p release/unpacked release/seen/deb release/seen/appimage release/seen/copy-deb release/seen/copy-appimage release/seen/often release/seen/share-deb release/seen/share-appimage release/seen/order-deb release/seen/order-appimage
dpkg-deb -x release/*.deb release/unpacked
program=$(find release/unpacked/opt -name session-but-better -type f)
(cd release && sha256sum ./*.deb ./*.AppImage | tee SHA256SUMS)
ci/only-what-it-needs.sh release/*.deb release/system
# the keychain of GNOME: without it the key of the messages would lie readable in the folder
find release/system/usr/lib -name 'libsecret-1.so.0' | grep . || { echo "RED: the deb does not bring libsecret"; exit 1; }
# for the shared mode a system of its own: with the keyring of GNOME, a bus, and the tool that looks into the keyring
only=" ${ONLY:-start copy share order} "
if [ -z "${OFTEN:-}" ] && [[ $only = *" share "* || $only = *" order "* ]]; then
  ci/only-what-it-needs.sh release/*.deb release/sharing gnome-keyring dbus-daemon systemd
fi
# Session 1.19.2 and our edition 1.18.5-better.1 as they were published, each with its check sum
if [ -z "${OFTEN:-}" ] && [[ $only = *" order "* ]]; then
  while read -r name sum from; do
    mkdir -p "release/published/$name"
    curl -sSfL --retry 5 --retry-all-errors -o "release/published/$name.deb" "https://github.com/$from"
    echo "$sum  release/published/$name.deb" | sha256sum -c
    dpkg-deb -x "release/published/$name.deb" "release/published/$name"
  done <<'PUBLISHED'
official 324844989191ed709ae342b0e0027d25cc28f41ec209100785930dad98b4794a session-foundation/session-desktop/releases/download/v1.19.2/session-desktop-linux-amd64-1.19.2.deb
old 348c8017c6277fea231d5929f978f2f85afe88ee943b320f7e0efaad92394bfd arf-io/session-desktop/releases/download/v1.18.5-better.1/session-desktop-linux-amd64-1.18.5-better.1.deb
PUBLISHED
fi
export only
# -noreset: a screen that starts afresh when its last program has ended turns the next one away for that moment
# the screen, which nobody sees, has a system of its own: what it needs must not help the program
ci/only-what-it-needs.sh xvfb release/screen xdotool
mkdir release/screen.file
# the mouse comes from there too, with its own libraries, because /usr is the program's by then
libraries=$(realpath "$(dirname "$(find release/screen/usr/lib -name 'libxdo.so.3' | head -1)")")
export XDOTOOL="$libraries/ld-linux-x86-64.so.2 --library-path $libraries $PWD/release/screen/usr/bin/xdotool"
export SCREEN_FILE=$PWD/release/screen.file/Xvfb_screen0
# a network of its own, with nothing in it but itself, and /usr of the system that was put together
FONTCONFIG_PATH=$PWD/release/system/etc/fonts DISPLAY=:77 unshare -rmn bash -ec '
  ip link set lo up
  df -h /dev/shm | tail -1
  unshare -m bash -ec "mount --bind release/screen/usr /usr; exec Xvfb :77 -screen 0 1280x900x24 -nolisten tcp -noreset -fbdir release/screen.file" > release/seen/screen.log 2>&1 &
  screen=$!
  trap "kill $screen 2>/dev/null || true" EXIT
  for i in $(seq 50); do [ -S /tmp/.X11-unix/X77 ] && break; sleep 0.2; done
  [ -S /tmp/.X11-unix/X77 ] && kill -0 $screen || { echo "RED: no screen, the program was not started"; cat release/seen/screen.log; exit 1; }
  # one red test does not keep the others from their turn
  rc=0
  if [ -d release/sharing ]; then
    unshare -m bash -ec "mount --bind release/sharing/usr /usr
      rc=0
      if [[ \$only = *\" order \"* ]]; then
        \"\$1\" ci/order.mjs \"\$2\" release/seen/order-deb release/published/{official,old}/opt/Session/session-desktop || rc=1
        \"\$1\" ci/order.mjs \"\$3\" release/seen/order-appimage release/published/{official,old}/opt/Session/session-desktop || rc=1
      fi
      if [[ \$only = *\" share \"* ]]; then
        \"\$1\" ci/share.mjs \"\$2\" release/seen/share-deb \"\${2%/*}\" || rc=1
        \"\$1\" ci/share.mjs \"\$3\" release/seen/share-appimage \"\${2%/*}\" || rc=1
      fi
      exit \$rc" - "$1" "$2" "$3" || rc=1
  fi
  if [[ $only != *" start "* && $only != *" copy "* && -z ${OFTEN:-} ]]; then exit $rc; fi
  mount --bind release/system/usr /usr
  if [ -n "${OFTEN:-}" ] && [ -n "${ENDS:-}" ]; then "$1" ci/end-often.mjs release/seen/often "$OFTEN" "$2"; exit; fi
  if [ -n "${OFTEN:-}" ]; then "$1" ci/start-often.mjs release/seen/often "$OFTEN" "$2" "$3"; exit; fi
  if [[ $only = *" start "* ]]; then
    "$1" ci/real-start.mjs "$2" release/seen/deb || rc=1
    "$1" ci/real-start.mjs "$3" release/seen/appimage || rc=1
  fi
  if [[ $only = *" copy "* ]]; then
    "$1" ci/copy-offer.mjs "$2" release/seen/copy-deb || rc=1
    "$1" ci/copy-offer.mjs "$3" release/seen/copy-appimage || rc=1
  fi
  exit $rc' - \
  "$(node -p process.execPath)" "$program" "$(echo release/*.AppImage)"
