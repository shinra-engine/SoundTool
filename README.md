# SoundTool

A browser app for transcribing music by ear: piano-roll spectrum, chord and tempo detection, slow-down and pitch shift, A–B loop, EQ, vocal cut, and automatic transcription to MIDI.

https://shinra-engine.github.io/SoundTool/

The audio analysis and DSP run in [sound-core](https://github.com/shinra-engine/sound-core) (Rust → WebAssembly). Each deploy downloads the wasm from sound-core's latest release.

## Develop

```sh
npm install
npm run wasm:fetch   # latest released sound-core.wasm → static/
npm run dev          # http://localhost:5173/SoundTool/
```

To build sound-core yourself instead, check out `shinra-engine/sound-core` next to this repo (`../sound-core`) and run `npm run wasm`.

Docker: `docker compose up` serves the dev server on http://127.0.0.1:24134/SoundTool/.

## Keys

Space play/pause · ←/→ seek (Shift: 10 s) · Home start · A / B / L loop · `[` `]` speed · `-` `+` pitch · T tap tempo · F follow playhead

## Deploy

Pushes to `main` run **Test** (secret scan, lint, type check) and **Deploy site** (GitHub Pages).
After a new sound-core release, run **Deploy site** by hand to pick up the new wasm.

See [DEV_PLAN.md](DEV_PLAN.md) for the architecture and roadmap.
