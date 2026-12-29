#!/usr/bin/env bash

# Starts the program on Linux, from every package. afterPackHook.js gives this script the name of the
# program, and the program that name plus "-bin".
#
# Chromium shows web content in a sandbox. It sets that up before any code of ours runs, so what to do
# on a system that does not allow it has to be decided here: the person is asked, and without a yes
# nothing is started. The sandbox is never switched off in silence.

self="$(readlink -f "${BASH_SOURCE[0]}")"
here="$(dirname "$self")"
name="$(basename "$self")"
program="$self-bin"

in_appimage() {
  [[ -n "$APPDIR" && "$here/" == "$(readlink -f "$APPDIR")"/* ]]
}

sandbox_possible() {
  if ! in_appimage; then
    # an installed program can have the helper of root instead (never inside an AppImage: its mount
    # does not honour setuid), or an AppArmor profile, which does not hold for the test below
    [[ -u "$here/chrome-sandbox" && "$(stat -c %u "$here/chrome-sandbox")" == 0 ]] && return 0
    [[ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" == 1 &&
      -e "/etc/apparmor.d/$name" ]] && return 0
  fi
  if ! command -v unshare >/dev/null; then
    [[ "$(cat /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null)" != 0 &&
      "$(cat /proc/sys/user/max_user_namespaces 2>/dev/null)" != 0 ]]
    return
  fi
  # not only whether a namespace can be made, but whether it gives the rights that Chromium needs
  unshare --user --map-root-user --net true 2>/dev/null
}

for argument in "$@"; do
  # the person has decided, or this is a further account of a program that was allowed to start
  [[ "$argument" == --no-sandbox ]] && exec "$program" "$@"
done

sandbox_possible && exec "$program" "$@"

if [[ "$SESSION_BUT_BETTER_NO_SANDBOX" != 1 ]]; then
  echo "$name: this system does not allow the sandbox that protects you from harmful content." >&2
  echo "$name: to start without that protection, use --no-sandbox or answer the question." >&2
  "$program" --no-sandbox "$@" --ask-about-sandbox
  # GO_ON_WITHOUT_SANDBOX in ts/node/sandbox_question.ts
  [[ $? == 10 ]] || exit 1
fi
exec "$program" --no-sandbox "$@"
