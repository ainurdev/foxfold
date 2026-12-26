#!/usr/bin/env bash
# Install or update Foxfold, and Sine when it is missing, on Linux or macOS.
#
#   curl -fsSL https://raw.githubusercontent.com/ainurdev/foxfold/main/install.sh | bash
#
# It asks for one Firefox profile, shows what will change and waits for a yes.
# Sine is set up the way its manual guide describes, from official release files
# checked against the SHA-256 digests below:
# https://github.com/sineorg/docs/blob/main/src/installation.md
#
# Two small files go into Firefox's own folder. sudo copies them when that folder
# needs it. Nothing that was downloaded ever runs as root, or runs at all here.
# Everything is a function, so a download that stops halfway does nothing.
# Works with the bash 3.2 and awk that come with macOS.
set -u

BOOTLOADER=https://github.com/sineorg/bootloader/releases/download/v0.1.4
ENGINE=https://github.com/CosmoCreeper/Sine/releases/download/v2.3.3
FOXFOLD=https://github.com/ainurdev/foxfold/archive/refs/heads/main.tar.gz
PROGRAM_SHA256=55cc14ebd141a32d746cfe93fc8ad9856eb0d553cc3727d3e408617e73d4ac4d
PROFILE_SHA256=285b3d589cc979f11f01c9c77410b717694ccc4f32cc1cb08bd6d8909fb98e00
ENGINE_SHA256=c98be8e0234e8c4d5b41dc277bd201a365a2dcc418dcba82d4749d27a64a3d65

HOOK='chrome://userscripts/content/sine.sys.mjs'
STAGE=""
PROBLEM=""

say() { printf '%s\n' "$*" >&3; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }
cancel() { say; say "Cancelled. Nothing was changed."; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

# The script itself may be arriving on stdin, so answers come from the terminal.
ask() {
  printf '%s' "$1" >&3
  IFS= read -r ANSWER <&3 || cancel
}

cleanup() { if [ -n "$STAGE" ]; then rm -rf -- "$STAGE"; fi; }

# --- checks that only read ------------------------------------------------

# Set PROFILE and APP from a typed path, or explain in PROBLEM.
check_profile() {
  local path=$1 name
  PROBLEM=""
  path="${path#"${path%%[![:space:]]*}"}"
  path="${path%"${path##*[![:space:]]}"}"
  case "$path" in
    \"*\" | \'*\') path="${path#?}"; path="${path%?}" ;;
  esac
  while [ "${#path}" -gt 1 ] && [ "${path%/}" != "$path" ]; do path="${path%/}"; done
  case "$path" in
    *[[:cntrl:]]*) PROBLEM="That path has control characters in it."; return 1 ;;
    /*) ;;
    *) PROBLEM="Paste the full path. It starts with a slash."; return 1 ;;
  esac
  [ -d "$path" ] || { PROBLEM="There is no folder at $path"; return 1; }
  [ ! -L "$path" ] || { PROBLEM="That path is a link. Paste the folder it points to."; return 1; }
  PROFILE=$(cd -P -- "$path" && pwd -P) || { PROBLEM="That folder can't be opened."; return 1; }
  if [ ! -f "$PROFILE/prefs.js" ] || [ ! -f "$PROFILE/compatibility.ini" ]; then
    PROBLEM="That isn't a used Firefox profile."
    case "$PROFILE" in
      */.cache/* | */Library/Caches/*) PROBLEM="That is the Local Directory, which only holds cache. Copy the Root Directory." ;;
      *) PROBLEM="$PROBLEM If it's new, open it in Firefox once, quit, and try again." ;;
    esac
    return 1
  fi
  if [ ! -O "$PROFILE" ] || [ ! -w "$PROFILE" ]; then
    PROBLEM="That profile belongs to another user. Run this as its owner, without sudo."; return 1
  fi
  for name in prefs.js compatibility.ini chrome chrome/utils chrome/JS chrome/sine-mods \
    chrome/sine-mods/mods.json chrome/sine-mods/sine-workspaces foxfold-backups; do
    if [ -L "$PROFILE/$name" ]; then
      PROBLEM="$PROFILE/$name is a link to somewhere else, so this script won't write through it."; return 1
    fi
  done
  # Firefox records which installation last opened the profile.
  APP=$(LC_ALL=C sed -n 's/^LastPlatformDir=//p' "$PROFILE/compatibility.ini" | head -n 1 | tr -d '\r')
  case "$APP" in
    /snap/* | /app/* | /nix/*)
      PROBLEM="This profile uses a Snap, Flatpak or Nix Firefox. Its program folder is read-only, so Sine can't be added this way. Use Mozilla's build or your distribution's package."
      return 1 ;;
    /*) ;;
    *) APP="" ;;
  esac
  if [ -z "$APP" ] || [ ! -f "$APP/application.ini" ]; then
    PROBLEM="Can't find the Firefox that uses this profile. Open the profile once, quit, and try again."
    return 1
  fi
}

# Firefox holds a lock on .parentlock while a profile is open. The file, and on
# Linux the "lock" link, can both outlive it, so look for the lock itself.
profile_in_use() {
  local file="$PROFILE/.parentlock" inode
  [ -e "$file" ] || return 1
  if [ -r /proc/locks ]; then
    # shellcheck disable=SC2012 # The inode comes first, whatever the name is.
    inode=$(LC_ALL=C ls -di -- "$file" | awk '{print $1; exit}')
    grep -q ":$inode " /proc/locks
  elif have lsof || [ -x /usr/sbin/lsof ]; then
    [ -n "$(PATH="$PATH:/usr/sbin" lsof -t -- "$file" 2>/dev/null)" ]
  else
    die "Can't tell whether Firefox is closed, because lsof is missing."
  fi
}

prefs() { LC_ALL=C grep -hE "^[[:space:]]*[a-zA-Z]*[pP]ref\([\"']general\.config\.$1[\"']" "$APP"/defaults/pref/*.js 2>/dev/null; }

# Set HOOK_STATE to ready, missing or conflict.
check_hook() {
  local names
  HOOK_STATE=conflict
  names=$(prefs filename)
  if [ -e "$APP/config.js" ] || [ -L "$APP/config.js" ]; then
    LC_ALL=C grep -qF "$HOOK" "$APP/config.js" 2>/dev/null || return 0
  fi
  if [ -n "$names" ]; then
    # Another configuration may win, so every line has to be Sine's.
    if printf '%s\n' "$names" | grep -qvE "[\"']config\.js[\"']"; then return 0; fi
    prefs obscure_value | grep -qE ',[[:space:]]*0[[:space:]]*\)' || return 0
    prefs sandbox_enabled | grep -qE ',[[:space:]]*false[[:space:]]*\)' || return 0
    if [ -f "$APP/config.js" ]; then HOOK_STATE=ready; else HOOK_STATE=missing; fi
  elif [ -e "$APP/defaults/pref/config-prefs.js" ] || [ -L "$APP/defaults/pref/config-prefs.js" ]; then
    return 0
  else
    HOOK_STATE=missing
  fi
}

# Set LOADER_STATE to ready, missing or conflict, and ADD to the missing folders.
# Sine's updater deletes a folder before it downloads the new one, so an update
# that stops halfway leaves only the other. That half is kept.
check_loader() {
  local utils="" js=""
  if [ ! -e "$CHROME/utils" ]; then utils=missing
  elif [ -f "$CHROME/utils/chrome.manifest" ]; then utils=ready; fi
  if [ ! -e "$CHROME/JS" ]; then js=missing
  elif [ -f "$CHROME/JS/sine.sys.mjs" ]; then js=ready; fi
  ADD=""
  LOADER_STATE=missing
  case "$utils-$js" in
    ready-ready) LOADER_STATE=ready ;;
    missing-missing) ADD="JS utils" ;;
    missing-ready) ADD="utils" ;;
    ready-missing)
      ADD="JS"
      grep -q '\.\./sine-mods/' "$CHROME/utils/chrome.manifest" || LOADER_STATE=conflict ;;
    *) LOADER_STATE=conflict ;;
  esac
}

# --- mods.json ------------------------------------------------------------

# merge <entry.json> <mods.json>: print the list with its "sine-workspaces" value
# replaced or added. Every other byte stays as it was. Fails on invalid JSON.
merge() {
  LC_ALL=C awk '
    function bad() { exit 1 }
    function ws() { while (c[i] == " " || c[i] == "\t" || c[i] == "\r" || c[i] == "\n") i++ }
    function text(from, to,   out) { while (from <= to) out = out c[from++]; return out }
    function str(   n) {
      if (c[i] != "\"") bad()
      while (c[++i] != "\"") {
        if (i > len || c[i] < " ") bad()
        if (c[i] != "\\") continue
        if (c[++i] == "u") { for (n = 0; n < 4; n++) if (c[++i] !~ /^[0-9A-Fa-f]$/) bad() }
        else if (c[i] !~ /^["\\\/bfnrt]$/) bad()
      }
      i++
    }
    function value(top,   start, word) {
      ws()
      start = i
      if (c[i] == "\"") str()
      else if (c[i] == "{") {
        i++; ws()
        while (c[i] != "}" || word != "") {
          ws(); start = i; str(); word = text(start, i - 1)
          ws(); if (c[i++] != ":") bad()
          ws(); start = i; value(0)
          if (top) { members++; if (word == "\"sine-workspaces\"") { if (first) bad(); first = start; last = i - 1 } }
          ws()
          if (c[i] == "}") break
          if (c[i++] != ",") bad()
        }
        if (top) end = i
        i++
      } else if (top) bad()
      else if (c[i] == "[") {
        i++; ws()
        if (c[i] == "]") { i++; return }
        for (;;) { value(0); ws(); if (c[i] == "]") break; if (c[i++] != ",") bad() }
        i++
      } else {
        while (c[i] ~ /^[-+.0-9A-Za-z]$/) i++
        word = text(start, i - 1)
        if (word !~ /^(true|false|null|-?(0|[1-9][0-9]*)([.][0-9]+)?([eE][-+]?[0-9]+)?)$/) bad()
      }
    }
    FNR == NR { entry = entry (FNR > 1 ? "\n" : "") $0; next }
    { list = list (FNR > 1 ? "\n" : "") $0 }
    END {
      len = split(list, c, ""); i = 1
      value(1); ws()
      if (i <= len) bad()
      if (first) print text(1, first - 1) entry text(last + 1, len)
      else print text(1, end - 1) (members ? "," : "") "\"sine-workspaces\": " entry text(end, len)
    }' "$1" "$2"
}

# --- downloads ------------------------------------------------------------

fetch() {
  say "  $1"
  if have curl; then
    curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 -o "$2" -- "$1"
  else
    wget -q -O "$2" -- "$1"
  fi || die "The download failed. Nothing was changed. Check your connection and run this again."
}

verify() {
  local sum
  if have sha256sum; then sum=$(sha256sum <"$1")
  elif have shasum; then sum=$(shasum -a 256 <"$1")
  else die "This needs sha256sum or shasum to check downloads. Nothing was changed."; fi
  [ "${sum%% *}" = "$2" ] ||
    die "$(basename "$1") doesn't match its published checksum. Nothing was changed."
}

unpack() {
  mkdir -p "$2" || return 1
  if have unzip; then unzip -oq "$1" -d "$2"
  elif have bsdtar; then bsdtar -xf "$1" -C "$2"
  else python3 -I -m zipfile -e "$1" "$2"; fi
}

download() {
  local entry
  say
  say "Downloading"
  if [ "$HOOK_STATE" = missing ]; then
    fetch "$BOOTLOADER/program.zip" "$STAGE/program.zip"
    verify "$STAGE/program.zip" "$PROGRAM_SHA256"
    if ! unpack "$STAGE/program.zip" "$STAGE/program" || [ ! -f "$STAGE/program/config.js" ] ||
      [ ! -f "$STAGE/program/defaults/pref/config-prefs.js" ]; then
      die "Sine's startup files couldn't be unpacked. Nothing was changed."
    fi
  fi
  if [ "$LOADER_STATE" = missing ]; then
    fetch "$BOOTLOADER/profile.zip" "$STAGE/profile.zip"
    verify "$STAGE/profile.zip" "$PROFILE_SHA256"
    fetch "$ENGINE/engine.zip" "$STAGE/engine.zip"
    verify "$STAGE/engine.zip" "$ENGINE_SHA256"
    if ! unpack "$STAGE/profile.zip" "$STAGE/sine" || ! unpack "$STAGE/engine.zip" "$STAGE/sine" ||
      [ ! -f "$STAGE/sine/utils/chrome.manifest" ] || [ ! -f "$STAGE/sine/JS/sine.sys.mjs" ]; then
      die "Sine couldn't be unpacked. Nothing was changed."
    fi
  fi

  fetch "$FOXFOLD" "$STAGE/foxfold.tar.gz"
  mkdir "$STAGE/foxfold"
  tar -xzf "$STAGE/foxfold.tar.gz" -C "$STAGE/foxfold" --strip-components=1 ||
    die "Foxfold couldn't be unpacked. Nothing was changed."
  NEW="$STAGE/foxfold/mod"
  entry="$STAGE/foxfold/mod.entry.json"
  if ! grep -q '"id": "sine-workspaces"' "$entry" 2>/dev/null || [ -e "$NEW/config" ] ||
    [ ! -f "$NEW/src/workspaces.uc.mjs" ] || [ ! -f "$NEW/sine-chrome.manifest" ] ||
    [ -n "$(find "$STAGE/foxfold" -type l)" ]; then
    die "The download isn't a complete copy of Foxfold. Nothing was changed."
  fi

  if [ -e "$MODS/mods.json" ]; then cp "$MODS/mods.json" "$STAGE/old.json"; else echo '{}' >"$STAGE/old.json"; fi ||
    die "The mod list couldn't be read. Nothing was changed."
  merge "$entry" "$STAGE/old.json" >"$STAGE/mods.json" ||
    die "$MODS/mods.json isn't valid JSON, so it was left alone. Nothing was changed."
  # Reading the result back proves it is valid and holds the entry once.
  if ! merge "$entry" "$STAGE/mods.json" >"$STAGE/again.json" ||
    ! cmp -s "$STAGE/mods.json" "$STAGE/again.json"; then
    die "The new mod list didn't pass its check. Nothing was changed."
  fi
  # The new copy keeps your workspaces, rules and anything else in config.
  if [ -e "$MODS/sine-workspaces/config" ] || [ -L "$MODS/sine-workspaces/config" ]; then
    cp -Rp "$MODS/sine-workspaces/config" "$NEW/config" ||
      die "Your Foxfold settings couldn't be copied. Nothing was changed."
  fi
}

# --- changes --------------------------------------------------------------

# Copy the two startup files, skipping any that is already there.
# shellcheck disable=SC2016 # $1 and $2 belong to the inner shell.
COPY_HOOK='umask 022
mkdir -p "$2/defaults/pref" || exit 1
for f in config.js defaults/pref/config-prefs.js; do
  [ -e "$2/$f" ] || { cp "$1/$f" "$2/$f" && chmod 644 "$2/$f"; } || exit 1
done'

install_hook() {
  local dir="$APP"
  say
  say "Adding Sine's startup files to $APP"
  if [ -d "$APP/defaults/pref" ]; then dir="$APP/defaults/pref"
  elif [ -d "$APP/defaults" ]; then dir="$APP/defaults"; fi
  if [ -w "$APP" ] && [ -w "$dir" ]; then
    sh -c "$COPY_HOOK" sh "$STAGE/program" "$APP"
  elif have sudo; then
    say "That folder needs an administrator. sudo may ask for your password."
    sudo sh -c "$COPY_HOOK" sh "$STAGE/program" "$APP" <&3
  else
    say "That folder needs an administrator, and sudo isn't installed."
  fi
  check_hook
  [ "$HOOK_STATE" = ready ] && return
  if [ "$(uname -s)" = Darwin ]; then
    say
    say "macOS may be protecting Firefox. Open System Settings > Privacy & Security >"
    say "App Management, allow your terminal app, then run this again."
  fi
  die "Sine's startup files could not be added to $APP. Sine can't load without them, so your profile was not changed."
}

# Every step is a rename on one disk. If one fails, the earlier ones are undone.
install_profile() {
  local stamp made_chrome="" made_mods="" old_mod="" old_list="" new_mod="" new_list="" new_js=""
  stamp=$(date +%Y%m%d-%H%M%S)-$$
  BACKUP=""
  trap '' INT TERM HUP
  if
    { [ -d "$CHROME" ] || { mkdir "$CHROME" && made_chrome=1; }; } &&
    { [ -d "$MODS" ] || { mkdir "$MODS" && made_mods=1; }; } &&
    { { [ ! -e "$MODS/mods.json" ] && [ ! -e "$MODS/sine-workspaces" ]; } ||
      { mkdir -p "$PROFILE/foxfold-backups/$stamp" && BACKUP="$PROFILE/foxfold-backups/$stamp"; }; } &&
    { [ ! -e "$MODS/mods.json" ] || { cp -p "$MODS/mods.json" "$BACKUP/mods.json" && old_list=1; }; } &&
    { [ ! -e "$MODS/sine-workspaces" ] ||
      { mv "$MODS/sine-workspaces" "$BACKUP/sine-workspaces" && old_mod=1; }; } &&
    mv "$NEW" "$MODS/sine-workspaces" && new_mod=1 &&
    mv -f "$STAGE/mods.json" "$MODS/mods.json" && new_list=1 &&
    { [ "$ADD" = "${ADD#JS}" ] || { mv "$STAGE/sine/JS" "$CHROME/JS" && new_js=1; }; } &&
    { [ "$ADD" = "${ADD%utils}" ] || mv "$STAGE/sine/utils" "$CHROME/utils"; }
  then
    trap - INT TERM HUP
    return
  fi
  [ -z "$new_js" ] || rm -rf -- "$CHROME/JS"
  if [ -n "$new_list" ]; then
    if [ -n "$old_list" ]; then cp -p "$BACKUP/mods.json" "$MODS/mods.json"; else rm -f -- "$MODS/mods.json"; fi
  fi
  [ -z "$new_mod" ] || rm -rf -- "$MODS/sine-workspaces"
  [ -z "$old_mod" ] || mv "$BACKUP/sine-workspaces" "$MODS/sine-workspaces"
  [ -z "$made_mods" ] || rmdir "$MODS"
  [ -z "$made_chrome" ] || rmdir "$CHROME"
  die "The profile couldn't be updated, so the changes to it were undone.${BACKUP:+ A copy of what was there is in $BACKUP}"
}

wait_until_closed() {
  while profile_in_use; do
    say
    say "Firefox is using this profile. Quit Firefox completely."
    ask "Press Enter when it's closed, or type q to cancel: "
    case "$ANSWER" in [qQ]*) cancel ;; esac
  done
}

main() {
  local missing=""
  { exec 3<>/dev/tty; } 2>/dev/null || { echo "ERROR: Run this in a terminal, so it can ask for your profile." >&2; exit 1; }
  case "$(uname -s)" in
    Linux | Darwin) ;;
    *) die "This script is for Linux and macOS. On Windows, use install.ps1 in PowerShell." ;;
  esac
  have curl || have wget || missing="$missing curl"
  have awk || missing="$missing awk"
  have tar || missing="$missing tar"
  have unzip || have bsdtar || have python3 || missing="$missing unzip"
  [ -z "$missing" ] || die "Install$missing, then run this again."

  say "Foxfold for Firefox"
  say
  say "Open about:profiles in Firefox. Find the profile you want and copy its"
  say "Root Directory. Nothing changes until you say yes."
  while :; do
    say
    ask "Paste the Root Directory (Enter alone cancels): "
    [ -n "$ANSWER" ] || cancel
    check_profile "$ANSWER" && break
    say "$PROBLEM"
  done
  CHROME="$PROFILE/chrome"
  MODS="$CHROME/sine-mods"

  check_hook
  check_loader
  [ "$HOOK_STATE" != conflict ] || die "$APP already has a different startup configuration (config.js or a general.config preference). Nothing was changed. Remove it or merge Sine by hand: https://github.com/sineorg/docs/blob/main/src/installation.md"
  [ "$LOADER_STATE" != conflict ] || die "$CHROME already has a utils or JS folder that isn't a current Sine. Nothing was changed. Update Sine or move those folders away, then run this again."
  wait_until_closed

  say
  say "This will change"
  if [ "$HOOK_STATE" = missing ]; then
    say "  Firefox   $APP"
    say "            add Sine's startup files, config.js and defaults/pref/config-prefs.js"
  fi
  say "  Profile   $PROFILE"
  if [ "$ADD" = "JS utils" ]; then
    say "            add Sine 2.3.3 in chrome/utils and chrome/JS"
  elif [ -n "$ADD" ]; then
    say "            repair Sine by adding its missing chrome/$ADD"
  else
    say "            keep the Sine that is already there"
  fi
  if [ -e "$MODS/sine-workspaces" ]; then
    say "            update Foxfold, keeping your workspaces and settings"
  else
    say "            add Foxfold in chrome/sine-mods/sine-workspaces"
  fi
  say "            keep other mods, other profiles and your own chrome files"
  say
  ask "Continue? [y/N] "
  case "$ANSWER" in [yY] | [yY][eE][sS]) ;; *) cancel ;; esac

  trap cleanup EXIT
  trap 'exit 130' INT TERM HUP
  STAGE=$(mktemp -d "$PROFILE/.foxfold-install.XXXXXX") || die "Can't write to that profile."
  download
  wait_until_closed
  [ "$HOOK_STATE" = ready ] || install_hook
  # The password prompt can take a while. Look once more before the profile changes.
  wait_until_closed
  install_profile

  say
  if grep -q '^InvalidateCaches=' "$PROFILE/compatibility.ini" ||
    printf '\nInvalidateCaches=1\n' >>"$PROFILE/compatibility.ini"; then
    say "Foxfold is installed. Open Firefox with this profile."
  else
    say "Foxfold is installed. Open Firefox with this profile, go to about:support and"
    say "choose Clear startup cache."
  fi
  say "  1. Right-click the tab strip and choose Turn on Vertical Tabs."
  say "  2. Pick a look in about:preferences#workspaces."
  [ -z "$ADD" ] || say "Sine updates itself after the first starts. Keep Firefox open for a minute each time."
  [ -z "$BACKUP" ] || say "The previous files are in $BACKUP"
  say "Run the same command again to update."
}

main "$@"
