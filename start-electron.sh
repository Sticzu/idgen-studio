#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
if [[ ${1-} != --idgen-nix-launcher ]]; then
    export IDGEN_LAUNCHER="$DIR/start-electron.sh"
    exec nix-shell "$DIR/shell.nix" --run 'exec bash "$IDGEN_LAUNCHER" --idgen-nix-launcher'
fi
shift
cd -- "$DIR"

exec electron "$DIR/main-electron.js"
