#!/bin/sh
# ./start.sh                     opens Hamlet on a small practice project
# ./start.sh path/harness.json   opens it on yours (make one with: node src/setup.ts path/to/your/repo)
# It runs until you press Control-C.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
need() { command -v "$1" >/dev/null 2>&1 || { echo "Hamlet needs $1: $2"; exit 1; }; }
[ "$(uname)" = Darwin ] || { echo "Hamlet is made for macOS."; exit 1; }
need node "install Node 24 or later from https://nodejs.org"
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 24 ] || { echo "Hamlet needs Node 24 or later. This is $(node --version)."; exit 1; }
need git "run xcode-select --install"
need claude "see https://code.claude.com/docs/en/setup"
if [ ! -f "$here/node_modules/.draw/draw.js" ] || [ "$here/package-lock.json" -nt "$here/node_modules/.package-lock.json" ]; then (cd "$here" && npm install --no-fund --no-audit); fi
settings="${1:-}"
if [ -z "$settings" ]; then
  demo="$HOME/Hamlet/practice"
  if [ ! -d "$demo/repo" ]; then
    mkdir -p "$demo"
    git init -q --bare -b main "$demo/origin.git"
    git clone -q "$demo/origin.git" "$demo/repo" 2>/dev/null
    mkdir -p "$demo/repo/public"
    cp "$here/demo/server.js" "$here/demo/package.json" "$demo/repo/"
    cp "$here/demo/index.html" "$here/demo/style.css" "$demo/repo/public/"
    cp "$here/demo/harness.json" "$demo/"
    git -C "$demo/repo" add server.js package.json public
    git -C "$demo/repo" -c user.name=practice -c user.email=practice@localhost commit -qm "A practice site"
    git -C "$demo/repo" push -q origin main
  fi
  settings="$demo/harness.json"
fi
name="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).name' "$settings")"
link="${HARNESS_HOME:-$HOME/.harness}/$name.url"
rm -f "$link"
# The page opens by itself once the service has written its link.
( for _ in $(seq 1 60); do [ -s "$link" ] && { open "$(cat "$link")"; exit; }; sleep 0.5; done ) &
exec node "$here/src/main.ts" "$settings" "${PORT:-7340}"
