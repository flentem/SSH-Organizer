#!/usr/bin/env bash
# Build an installable SSH Organizer package (.vsix) from source.
#
# Usage:  ./scripts/build-vsix.sh [--skip-tests]
#
# Requires Node.js 20 or later (22 recommended, see .nvmrc) and npm.
# The resulting file is written to the project folder, e.g. ssh-organizer-0.4.4.vsix.
# Install it in VS Code with "Extensions: Install from VSIX…" or
#   code --install-extension ssh-organizer-<version>.vsix
set -euo pipefail

cd "$(dirname "$0")/.."

run_tests=true
case "${1:-}" in
    --skip-tests) run_tests=false ;;
    "") ;;
    *) echo "Usage: $0 [--skip-tests]" >&2; exit 2 ;;
esac

if ! command -v node >/dev/null 2>&1; then
    echo "Error: Node.js is not installed. Install Node.js 20 or later from https://nodejs.org/" >&2
    exit 1
fi
node_major=$(node -p 'process.versions.node.split(".")[0]')
if [ "$node_major" -lt 20 ]; then
    echo "Error: Node.js 20 or later is required to build the package (found $(node --version))." >&2
    echo "With nvm, run: nvm install && nvm use" >&2
    exit 1
fi

echo "==> Installing build tools (npm ci)"
npm ci --no-audit --no-fund

if [ "$run_tests" = true ]; then
    echo "==> Running tests"
    if [ "$node_major" -ge 21 ]; then
        npm test
    else
        # Node 20's test runner does not expand glob patterns itself.
        node --test tests/*.test.js
    fi
fi

echo "==> Packaging"
npm run package

version=$(node -p 'require("./package.json").version')
name=$(node -p 'require("./package.json").name')
echo
echo "Done: $(pwd)/${name}-${version}.vsix"
echo "Install it with: code --install-extension ${name}-${version}.vsix"
