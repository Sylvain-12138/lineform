# Lineform 2.0 verification

## Baseline and artwork parity

The v1 baseline was captured in Chromium before editing the workbench. The saved 4:5 fixture contains a compound focal range, explicit line breaks, a cropped and rotated photograph with grayscale and opacity, and transparent pixels at the right edge.

- [Editable v1 fixture](fixtures/v2-baseline/v1-project.json)
- [Native 1080 × 1350 v1 PNG](fixtures/v2-baseline/v1-poster.png)
- [v1 Soft Graphite at 1440 × 900](fixtures/v2-baseline/v1-graphite-workbench.png)
- [v1 Silver Neutral at 1440 × 900](fixtures/v2-baseline/v1-silver-workbench.png)

Reopening the fixture in v2 produced byte-identical 1080 × 1350 PNG and JPEG downloads. The decoded pixels also matched in every channel, including the crop, typography, color, image effects, PNG alpha, and JPEG white matte. The native PNG has SHA-256 `e773fadef4caaaad3f464e5fe7375807149d6920033df7d805cb97003c6f38c4`. Exported JSON matched the original document on reopen and re-export.

## Browser checks

| Area | Checks run in the live workbench |
| --- | --- |
| Startup and passage edits | Fresh shell and one modal, textarea focus, blank validation, sample Apply, clipboard paste, draft-only behavior, Escape and focus return, initial JSON chooser, and later copy changes with manual geometry retained. A deliberately failed font request kept the draft. A delayed first recommendation could not overwrite an imported project. |
| Themes and responsive layout | Soft Graphite and Silver Neutral reviewed at 1440 × 900, at the 761/760 px breakpoint, and at 390 and 320 px on the compact layout. Checked keyboard focus, disabled controls, menu bounds, independent rail scrolling, and drawer resizing. Black, white, and a custom gray reached the backdrop. The custom value persisted after refresh, and theme switching reset it to gray 40 or gray 214. Chromium identified Inter and Noto Sans SC from localhost in the UI. |
| Layers | Desktop Shift selection and drag stacking with one-step undo. Touch selection, move-up, visibility, lock, duplicate and delete. Secondary actions appeared on focus and selection while the hidden and locked statuses stayed visible on inactive rows. |
| Properties and Type Lens | Numeric entry, arrow adjustment, drag threshold, live mouse and touch scrubbing, one undo and redo, Escape, pointer cancellation, and unexpected capture-loss rollback. A vertical touch drag from the scrub area still scrolled the panel. Type Lens keyboard and pointer handles, one-grapheme targets, surrounding fragment style and inheritance, compound JSON reopening, and IME composition with one undo. |
| Selection and guides | Approximate 20%, 47%, 100%, and 200% effective artwork-to-screen scales at DPR 1 and 2, with rotated and small objects. Object, artboard-center and equal-spacing feedback, actual resize dimensions, contrast over light, dark and saturated art and transparent pixels, 4 CSS px acquisition and release hysteresis, Alt bypass, and cleanup on release, Escape, blur or capture loss. Checked reduced-motion hover timing and keyboard versus pointer focus. |
| Touch and preview | 390 × 844 and 320 px with touch emulation, including larger hit areas on a rotated handle, pinch zoom and touch cancellation. At a simulated 425 px keyboard-height viewport, the passage field and Apply were reachable. The 320 px language selector was widened and rechecked. Clean Preview kept the live surround and removed editing aids. |

The production TypeScript and Vite build passed. Browser tests used Chromium, including emulation for touch and a reduced viewport for keyboard space. Physical mobile devices, native keyboard overlays, and Safari remain outside the verified scope.
