#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"

# On NixOS, enter nix-shell automatically if not already inside it
if [[ ${1-} != --idgen-nix-launcher ]]; then
    if [[ -f /etc/NIXOS && -z ${IN_NIX_SHELL-} && -f "$DIR/shell.nix" ]] && command -v nix-shell >/dev/null 2>&1; then
        export IDGEN_LAUNCHER="$DIR/start-electron.sh"
        if [[ $# -gt 0 ]]; then
            ARGS_ESCAPED="$(printf ' %q' "$@")"
        else
            ARGS_ESCAPED=""
        fi
        exec nix-shell "$DIR/shell.nix" --run "exec bash \"\$IDGEN_LAUNCHER\" --idgen-nix-launcher${ARGS_ESCAPED}"
    fi
else
    shift
fi

cd -- "$DIR"

if ! command -v node >/dev/null 2>&1; then
    echo "Błąd: Node.js nie jest zainstalowany. Zainstaluj Node.js 20+ (np. na Debian/Ubuntu: sudo apt install nodejs npm)." >&2
    exit 1
fi

if [[ ! -d "$DIR/node_modules/@napi-rs/canvas" ]]; then
    if command -v npm >/dev/null 2>&1; then
        echo "[IDGen Studio] Instalowanie zależności npm..."
        npm install --no-audit --no-fund
    else
        echo "Błąd: Brak katalogu node_modules oraz npm. Zainstaluj npm i uruchom 'npm install'." >&2
        exit 1
    fi
fi

exec node "$DIR/scripts/start-electron.js" "$@"
