# Progress strip and job chip

The progress card moves out of the step panel (user decision A+E, 2026-12-17). The full card lives in the top-bar job tray.
Each step header gets a slim strip that is always present, so the settings below it never move. The strip builds on the
step queue spec (it also hosts the queue's status lines).

## 1. Step header strip

**Layout**
- A 28 px row directly under the step title row, full panel width, always present.
- Text on the left (12 px), actions on the right.
- A hairline along its bottom edge doubles as the divider above the settings.
- While running, a 2 px accent bar fills that line. It is determinate when sclab reports progress; otherwise a slow
  sliding segment moves along it.
- It is the one place for a step's state: it also hosts the queue status lines.
- A strip shows only its own step's state (user, 2026-12-17). While another step runs, it shows nothing about that run.
  It keeps its own state ("Not run yet", "Ran …", "Queued …"): no bar, no Cancel, no "see jobs". The other step's
  progress shows only in its own strip and in the top-bar chip and tray.

**Looks**

| State | Left | Right |
|---|---|---|
| Never run | muted "Not run yet" | |
| Done | check + muted "Ran 4 min ago · 12 s" ("Ran 4 min ago · settings changed" once settings differ) | "View results" (link), only when the step has results to view |
| Queued | clock + "Queued · 2nd · after PCA" | "Remove from queue" |
| Running | "Running · 1:23" ("Running · computing neighbors · 1:23" with a phase from sclab) | "Cancel" (quiet text button) |
| Needs attention while running (can't interrupt, keep waiting, restoring) | amber "Running · 3:10 · see jobs" ("see jobs" opens the tray) | "Cancel" |
| Failed | danger "Failed · <first line of the error>" | "Details" (popover under the strip: full message and "Copy") |
| Not run by the queue | amber "Not run · PCA failed" (and the other reasons) | |
| Stopped | muted "Stopped · 0:42" | |

- **"Last run succeeded" is gone** from the step's run area (it repeated the strip). "View results" (same action: opens the
  run's views in History & tables) moved to the right side of the strip's done state. The restored lines in the run area
  stay where they are.

## 2. Top-bar chip

- **Running:** a small spinner, then "PCA · 1:23 · 2 queued" (no "· 0 queued"). A 2 px bar runs along the chip's bottom
  edge. Clicking the chip opens the tray.
- **.h5ad export:** the chip names the file: "Exporting pbmc-12k.h5ad · 0:12" (other exports keep "Exporting Excel" and
  so on).
- **After a failure,** until the tray is opened: a danger dot and "PCA failed".
- **Idle:** as today.

## 3. Tray vs strip

- **The tray** holds the full card: Cancel, Stop with its confirm, "Can't interrupt" with "Keep waiting", restoring, and the
  size and time lines.
- **The strip** has Cancel only (the same action as the tray's Cancel). For anything that needs a decision it shows the
  "see jobs" hint.

## 4. Jobs that aren't steps

- Loading a dataset, Merge, S3 upload and export appear in the chip and the tray only.
- Exception: with no dataset open, loading keeps the Boot screen.
- File uploads that belong to a step (Attach Metadata) show in that step's strip.

## 5. Dataset switch

- No scrim card.
- A light dim stays on the workspace, so no one edits stale content.
- The chip reads "Opening pbmc-12k".
