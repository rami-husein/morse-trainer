# Morse Trainer

Local-only browser Morse code trainer: a procedural 3D telegraph key (click, tap, or hold / Space) with a Web Audio sidetone and live decoding using ITU timing rules.

## Run

```sh
npm install
npm run dev      # Vite dev server
npm run check    # tsc --noEmit + Vitest decoder tests
```

Timing rules, decoder API, and UI are documented in `SPEC.md`.
