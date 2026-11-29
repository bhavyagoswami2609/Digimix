# Digimixer Project Rules

## 1. Human-Crafted UI Standards (No AI-Generated Clichés)
- **No gradient fills** on progress bars, buttons, badges, or backgrounds; use solid, high-contrast tokens from `src/styles/tokens.css`.
- **No `border-left` accent stripes** on regular list/control rows (use subtle background tints instead).
- **No dramatic `box-shadow`s or `backdrop-filter` glassmorphism**; rely on solid surfaces (`#090909`, `#101010`, `#161616`), 1px hairline borders, and whitespace.
- **No all-caps abuse**: reserve `text-transform: uppercase` + wide letter-spacing strictly for table/column headers and mono axis tags.
- **No inline `style="..."` in TypeScript templates** or `.style.display` toggles for state visibility; use scoped CSS classes in `src/styles/screens.css` and the semantic `hidden` attribute.
- **Strict 4px grid & token discipline**: use `--s-*`, `--text-*`, and `--color-*` tokens rather than raw pixel/hex literals.
- **Concise hardware-inspired copy**: avoid verbose, patronizing explanations.

## 2. Gesture Engine & Calibration Invariants
- **Zero-latency transport & grab**: `thumbs_up` (Play/Pause) and pinch grabs MUST remain at `0 ms` hold delay. Never re-map `open` palm to `play_pause`.
- **Pose separation**: preserve knuckle-axis `thumbLateral` deadband between Rock-On (`thumbLateral <= inwardLat`) and Spider-Man (`thumbLateral >= outwardLat`), and keep `ROTATE_THRESHOLD_DEG` (`55°`) for tilt-left Restart / tilt-right Cue.
- **Deconfliction**: preserve `POST_GRAB_GUARD_MS` (`700 ms`) after slider release and the `restResetMs` (`350 ms`) duplicate-sign latch in `TriggerDetector`.
- **Calibration-first**: always read user thresholds from `getActiveCalibrationProfile()` rather than hardcoding static ratios.
