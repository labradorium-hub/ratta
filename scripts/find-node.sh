#!/usr/bin/env bash
# find-node.sh — print an absolute path to a usable Node.js, checking PATH then
# the usual version managers / install locations (nvm, Homebrew, Volta, asdf,
# mise, fnm). Exit non-zero if none found. Used by mac-ship.sh / mac-setup.sh so
# launchd and non-login shells still find Node.
set +e
c="$(command -v node 2>/dev/null)"; [ -n "$c" ] && { echo "$c"; exit 0; }

for nd in "${NVM_DIR:-$HOME/.nvm}" "$HOME/.nvm"; do
  if [ -d "$nd/versions/node" ]; then
    best="$(ls -1 "$nd/versions/node" 2>/dev/null | sort -V | tail -1)"
    [ -n "$best" ] && [ -x "$nd/versions/node/$best/bin/node" ] && { echo "$nd/versions/node/$best/bin/node"; exit 0; }
  fi
done

for c in /opt/homebrew/bin/node /usr/local/bin/node "$HOME/.volta/bin/node" "$HOME/.asdf/shims/node"; do
  [ -x "$c" ] && { echo "$c"; exit 0; }
done

for c in "$HOME"/.local/share/mise/installs/node/*/bin/node; do [ -x "$c" ] && { echo "$c"; exit 0; }; done
for c in "$HOME"/Library/Application\ Support/fnm/node-versions/*/installation/bin/node; do
  [ -x "$c" ] && { echo "$c"; exit 0; }
done
exit 1
