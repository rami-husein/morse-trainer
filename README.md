# Morse Trainer

Live: https://rami-husein.github.io/morse-trainer/

Local-only browser Morse code trainer: a procedural 3D telegraph key (click, tap, or hold / Space) with a Web Audio sidetone and live decoding. Controls: WPM slider, Gap WPM slider (lower = longer pause allowed between symbols before a letter ends), Sound toggle, Backspace, Clear, and a Morse chart; see `SPEC.md` for timing rules and API.

## Run

```sh
npm install
npm run dev      # Vite dev server
npm run check    # tsc --noEmit + Vitest decoder tests
```

Timing rules, decoder API, and UI are documented in `SPEC.md`.
