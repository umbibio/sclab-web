# Packages and memory

Designer spec, 2026-12-18. Strings are verbatim.

## 1. Open dialog Backend area, and Packages

- Backend area: one muted line, "Memory limit · 4.0 GB" (browser), or "Kernel limit · 64 GB" (server, a glossary
  term). No verdicts.
- Then a quiet link, "Packages…".
- Packages is one component used in two places: the Settings › Packages page, and a dialog with the same content when
  opened from the Open dialog, so the Open dialog isn't lost.
- Layout:
  - Segmented "Browser | Server" at the top. Server appears only when connected, and starts selected when the backend
    is a server.
  - Two groups: "Installed" and "Available".
  - Rows: package name (monospace), version, what it enables (the same notes as in server setup, e.g. "Doublet
    detection · scrublet"), and on the right "Install" (Available) or nothing (Installed).
- Server installs use the existing confirm with the exact command. Browser installs need no confirm.
- R packages appear only on servers with R, as today.

## 2. Settings › Memory

- Top: a bar with "2.1 of 4.0 GB". Label "Browser memory" or "Kernel memory". If the number is an estimate, add a
  muted "· estimate".
- Over 80%: amber bar, plus the line "Close to the limit · free memory below".
- Rows (name, size right-aligned, action):
  - "pbmc-12k (open)" · 1.4 GB · no action.
  - "Bladder" · 0.5 GB · "Close" (the existing unsaved confirm). One row per other dataset held.
  - "Restore points · 6" · 0.3 GB · "Keep latest only". Confirm: "Drop 5 restore points? · you can't go back past
    them".
  - "Caches" · 0.1 GB · "Clear". No confirm.
  - "Other" · the remainder, muted, no action.
- Unknown sizes show "—", with tooltip "Size unknown".
- Refresh on open, and every 10 s while the page is visible.
- After an action, toast "Freed 0.3 GB".

### Backend RPC

The sizes come from a Python RPC (`memory.report`) returning:

- the total used and the limit (browser: wasm heap and the configured limit; kernel: process RSS and the cgroup/system
  limit if known; estimates marked);
- per-dataset sizes (AnnData nbytes estimate);
- restore points: count and bytes, wherever they live, browser storage or MEMFS included;
- caches: what the app caches, e.g. expression/table/zarr caches.

Plus actions:

- drop restore points except the latest;
- clear caches.

Both backends; existing functions reused where they exist.
