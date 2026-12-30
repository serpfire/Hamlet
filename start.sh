#!/bin/sh
# ./start.sh                     opens Hamlet on a small practice project
# ./start.sh path/harness.json   opens it on yours (make one with: node src/setup.ts path/to/your/repo)
# It runs until you press Control-C.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
need() { command -v "$1" >/dev/null 2>&1 || { echo "Hamlet needs $1: $2"; exit 1; }; }
case "$(uname)" in
  Darwin) ;;
  Linux) case "$(uname -r)" in *-Microsoft) echo "Hamlet needs WSL2, and this is WSL1. In PowerShell, run: wsl --set-version <distribution> 2"; exit 1 ;; esac ;;
  *) echo "Hamlet runs on macOS and Linux. On Windows, start it inside WSL2."; exit 1 ;;
esac
need node "install Node 24.2 or later from https://nodejs.org"
node -e 'var v = process.versions.node.split(".").map(Number); process.exit(v[0] > 24 || (v[0] === 24 && v[1] >= 2) ? 0 : 1)' || { echo "Hamlet needs Node 24.2 or later. This is $(node --version)."; exit 1; }
if [ "$(uname)" = Darwin ]; then need git "run xcode-select --install"; else need git "install git"; fi
git merge-tree -h 2>&1 | grep -q merge-base || { echo "Hamlet needs Git 2.40 or later. This is $(git --version). To update it: https://git-scm.com/downloads"; exit 1; }
if [ "$(uname)" != Darwin ]; then
  need bwrap "it fences in the code that agents write. Run: sudo apt install bubblewrap (or your system's own way)"
  need socat "Claude Code's fence uses it. Run: sudo apt install socat (or your system's own way)"
  # Ubuntu 23.10 and later stop bubblewrap until they are told that it may do this.
  why="$(bwrap --ro-bind / / --dev /dev --unshare-net --unshare-pid --unshare-ipc --proc /proc true 2>&1)" || {
    echo "The fence around the code that agents write cannot start, so Hamlet does not either. bubblewrap says: $why"
    echo "On Ubuntu, this is most often its AppArmor setting: https://code.claude.com/docs/en/sandbox-troubleshooting#apparmor-restriction-stops-bubblewrap"
    exit 1
  }
fi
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
# In WSL the page opens in the browser of Windows, which reaches this machine by the name localhost.
show() {
  if [ "$(uname)" = Darwin ]; then open "$1"; return; fi
  if [ -e /proc/sys/fs/binfmt_misc/WSLInterop ] || [ -e /proc/sys/fs/binfmt_misc/WSLInterop-late ]; then
    at="$(printf %s "$1" | sed 's#//127\.0\.0\.1:#//localhost:#')"
    powershell.exe -NoProfile -Command "Start-Process '$at'" >/dev/null 2>&1 && return
    echo "Open the link in $link in your browser on Windows, with localhost in place of 127.0.0.1. It holds your key, so it is not shown here."; return
  fi
  { [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && xdg-open "$1" >/dev/null 2>&1; } || echo "Open the link in $link in your browser. It holds your key, so it is not shown here."
}
# The page opens by itself once the service has written its link.
( for _ in $(seq 1 60); do [ -s "$link" ] && { show "$(cat "$link")"; exit; }; sleep 0.5; done ) &
exec node "$here/src/main.ts" "$settings" "${PORT:-7340}"
