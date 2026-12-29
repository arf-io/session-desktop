#!/usr/bin/env bash
# only-what-it-needs.sh DEB FOLDER [NAME...] : unpacks into FOLDER what DEB (a file, or the name of a package) and the packages NAME name as needed, what that needs, and the few
# programs that every Debian has. Nothing of what is installed here counts, and nothing is installed here.
set -euo pipefail
deb=$1
if [ -f "$deb" ]; then deb=$(realpath "$deb"); fi
mkdir -p "$2"
folder=$(realpath "$2")
own=$folder.apt # what was downloaded stays beside it
mkdir -p "$own/state/lists/partial" "$own/cache/archives/partial"
: > "$own/status"
apt=(apt-get -qq -y -o "Dir::State=$own/state" -o "Dir::State::status=$own/status" -o "Dir::Cache=$own/cache"
  -o Debug::NoLocking=1 -o APT::Sandbox::User= -o APT::Install-Recommends=false -o Acquire::Retries=5)
"${apt[@]}" update
"${apt[@]}" --download-only install "$deb" "${@:3}" bash coreutils dash sed
for each in "$own"/cache/archives/*.deb; do dpkg-deb -x "$each" "$folder"; done
# Up to Debian 12 the C library and others still name /lib, /lib64, /bin and /sbin. On an installed system these are links
# into /usr since long, and only /usr is put in the place of ours.
for each in lib lib64 bin sbin; do
  if [ -d "$folder/$each" ] && [ ! -L "$folder/$each" ]; then
    mkdir -p "$folder/usr/$each"
    cp -a "$folder/$each/." "$folder/usr/$each/"
    rm -r "${folder:?}/$each"
    ln -s "usr/$each" "$folder/$each"
  fi
done
[ -e "$folder/usr/bin/sh" ] || ln -s dash "$folder/usr/bin/sh"
# What a real installation does after the unpacking, with the tools that came along: without the index of the settings
# every program with GTK's settings ends with a crash.
# shellcheck disable=SC2016 # for the shell inside
unshare -rm bash -ec 'mount --bind "$1/usr" /usr
  lib=$(echo /usr/lib/*-linux-gnu)
  schemas=$lib/glib-2.0/glib-compile-schemas
  loaders=$lib/gdk-pixbuf-2.0/gdk-pixbuf-query-loaders
  if [ -x "$schemas" ] && [ -d /usr/share/glib-2.0/schemas ]; then "$schemas" /usr/share/glib-2.0/schemas; fi
  if [ -x "$loaders" ]; then "$loaders" --update-cache; fi' - "$folder"
echo "$(find "$own/cache/archives" -name '*.deb' | wc -l) packages are what $(basename "$deb") needs"
