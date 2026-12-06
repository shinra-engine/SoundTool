#!/bin/sh
# Build sound-core.wasm from ../sound-core (sibling checkout of shinra-engine/sound-core) into static/ (for development).
set -e
cd "$(dirname "$0")/../../sound-core"
cargo build --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/sound_core.wasm "$OLDPWD/static/sound-core.wasm"
ls -l "$OLDPWD/static/sound-core.wasm"
