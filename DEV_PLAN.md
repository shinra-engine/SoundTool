# SoundTool development plan

SoundTool is a browser app for transcribing music by ear. It shows a piano-roll spectrum, chords and tempo, can slow audio down or shift its pitch, and transcribes notes to MIDI.
The DSP runs in **sound-core** (Rust → WebAssembly), which lives in its own repo: `shinra-engine/sound-core`.

## Architecture

```
shinra-engine/sound-core          shinra-engine/SoundTool
  Rust crate                        SvelteKit 2 + Svelte 5 runes + Tailwind 4 (static, GitHub Pages)
  tag v* → Test → Release           src/lib/sound-core/   typed wrapper over the sc_* exports
  asset: sound-core.wasm  ───────▶  static/sound-core.wasm  (CI downloads the latest release)
                                    src/lib/workers/      analysis worker (spectrum, tempo, chords, notes)
                                    static/player-worklet.js  AudioWorklet: speed/pitch, vocal cut, EQ
                                    src/lib/components/   PianoRoll (canvas), EqPanel
```

- **Main thread:** decodes audio with `decodeAudioData`, then draws the piano roll on a canvas, one visible window at a time.
- **Analysis worker:**
  - Runs `sc_analyze_range` in 400-frame chunks and streams rows back, so the roll fills in as it goes.
  - Keeps the spectrum of the selected plane in wasm memory for tempo, chord and transcription requests.
- **Playback worklet:** instantiates the same wasm, then runs SpeedPitch, the stereo matrix and the EQ in 2048-frame blocks.

### Releases

| Repo       | Trigger                        | Result                                                                                                                                         |
| ---------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| sound-core | push tag `v*`                  | **Test**: Docker build runs fmt, clippy, tests and the wasm build. Then **Build and Release** attaches `sound-core.wasm` to the tag's release. |
| SoundTool  | push to `main`, or run by hand | **Test**: secret scan, lint, type check. **Deploy site**: downloads `releases/latest/download/sound-core.wasm`, builds and deploys Pages.      |

After a sound-core release, run **Deploy site** by hand (Actions → Deploy site → Run workflow) to pick up the new wasm.

### Local development

```sh
npm install
npm run wasm:fetch   # latest released sound-core.wasm → static/
npm run wasm         # or build it from a sibling checkout ../sound-core
npm run dev          # http://localhost:5173/SoundTool/
docker compose up    # same, in Docker, on http://127.0.0.1:24134/SoundTool/
```

## Status (v0.1)

Done and checked end to end in a browser (a generated C–Am–F–G song at 100 BPM):

- Open or drop any audio file the browser can decode.
- Piano-roll spectrum: C1–B7, 5 bins per semitone, 100 fps. Channel planes: Stereo, L−R, L+R, L, R. Gain and contrast controls.
- Tempo detection, coarse then refined to 0.01 BPM, with downbeat offset. Tap tempo fused with the audio tempo spectrum. Bar and beat grid.
- Chord strip, one chord per 2 beats.
- Automatic transcription (sensitivity, quantize), drawn as notes on the roll. Export to MIDI.
- Playback:
  - Speed 0.25–2× and pitch ±12 semitones, independent of each other.
  - Vocal cut (L−R), mono, left only and right only.
  - 10-band EQ.
  - A–B loop: drag on the ruler, or use the A, B and L keys.
- Navigation: playhead follows playback. Drag to scroll, Ctrl+wheel to zoom. Click a key to hear it.

## Roadmap

### 1. Analysis fidelity (sound-core)

- [ ] Differential tests: run the reference implementation's kernels in an x86 emulator (unicorn) on the same inputs and compare outputs value by value. Keep this local-only. Fix any differences in `spectrum`, `notes`, `harmony` and `dsp`.
- [ ] Chord templates: tune the default weights on a labelled set. Add user-defined chords (from chord tones), slash chords and an inversion toggle.
- [ ] Key estimation (Krumhansl profiles on the chroma), fed into `sc_chord` as the diatonic bonus.
- [ ] Expose `SharpSndSpc` / `SmoothSndSpc` as display options. Pass a sharpened spectrum B to the contrast blend, as the original does.
- [ ] 8-bit and float PCM paths. Variable tempo maps in transcription (multiple `TempoSeg`).

### 2. Editor features (SoundTool)

- [ ] F0 line overlay from `sc_analyze` aux data (plane F0, `AnalyzeFixFlg` reliability, `PitchFilter1` smoothing).
- [ ] Note editing: select, move, resize, add, delete, velocity. 16 track colours (`CheckUseTrack`). Undo/redo.
- [ ] Labels/markers with jump. Loop presets.
- [ ] Analysis settings panel: note range, bins per semitone, fps, kernel, A4 tuning.
- [ ] Recording from the microphone, analysed live.
- [ ] Note preview through the `CreateSound` synth (sine/square/saw), synced to playback.
- [ ] MIDI import. Export a chord list (text/CSV).
- [ ] Save and restore projects in IndexedDB: file, analysis settings, tempo, notes, markers.
- [ ] UI language toggle (日本語 / 中文 / English). Light theme.

### 3. Performance

- [ ] Analyzer handle in the FFI (`sc_analyzer_new/frame/free`), so the decimation pyramid isn't rebuilt for every chunk.
- [ ] Analysis spread over a pool of workers (`navigator.hardwareConcurrency`, up to 4).
- [ ] Build wasm with SIMD (`-C target-feature=+simd128`) and measure.
- [ ] Long files: keep the 1-plane spectrum at about 25 MB for a 5-minute song. Consider a u8 display cache and tiled rendering.

### 4. Quality and CI

- [ ] Vitest unit tests for the TS wrapper, the MIDI writer and the palette.
- [ ] Playwright e2e in CI: generated test song → tempo, chords, transcription, playback rate.
- [ ] sound-core: benchmarks; `cargo test` on wasm32-wasip1 in CI alongside the native run.
- [ ] Trigger SoundTool's deploy automatically after a sound-core release (`repository_dispatch` with a token).

### 5. More tools on sound-core

- [ ] Real-time pitch monitor (microphone → F0 → note display).
- [ ] Vocal extraction/removal beyond L−R: spectral masks via `SetSsWeight`/`SpcFilter`.
- [ ] On-screen keyboard instrument with metronome and MIDI recording.
- [ ] Vocal pitch editing with formant-preserving pitch shift (a larger sound-core addition).
