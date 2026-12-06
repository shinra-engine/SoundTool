#!/bin/sh
# Download sound-core.wasm from the latest sound-core release into static/ (what CI deploys).
set -e
cd "$(dirname "$0")/.."
curl --fail --silent --show-error --location -o static/sound-core.wasm \
	https://github.com/shinra-engine/sound-core/releases/latest/download/sound-core.wasm
ls -l static/sound-core.wasm
