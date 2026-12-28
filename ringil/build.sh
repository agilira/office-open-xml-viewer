#!/usr/bin/env bash
# Builds Ringil's office component: ringil/build.sh VERSION OUT
# Wants Rust with wasm32-unknown-unknown, wasm-pack, Node and pnpm.
set -euo pipefail
version=$1
mkdir -p "$2"
out=$(cd "$2" && pwd)
cd "$(dirname "$0")/.."
# where it was built never reaches the file
export RUSTFLAGS="--remap-path-prefix=$PWD=/src --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo"
export SOURCE_DATE_EPOCH=0 LC_ALL=C TZ=UTC

# no package runs a script of its own; the equations' engine is made here
pnpm install --frozen-lockfile --ignore-scripts
pnpm --filter @silurus/ooxml-core build:mathjax
for format in docx xlsx pptx; do pnpm --filter "@silurus/ooxml-$format" wasm; done
pnpm build:runtime
python3 -I ringil/pack.py dist "$out/office-$version.tar.gz"
