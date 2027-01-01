# Sessions, phase 1 (as built, 2026-12-29)

Spec: Mockups `layouts/specs/sessions.md` (linked from `layouts/HANDOFF.md` "Sessions"). Strings verbatim from its §11
(`SESSION_TEXT` in `src/lib/sessions.ts`). Phase 1 is Python in this browser only.

Code:

| Part | File |
| --- | --- |
| record format, ids, strings, list / delete / hint / pending helpers (pure) | `src/lib/sessions.ts` |
| the store interface and its adapters | `src/lib/storage/sessionStore.ts` |
| one tab per session | `src/lib/storage/sessionLock.ts` |
| the controller (begin, save, copies, resume, replay, second tab, delete) | `src/lib/state/sessions.svelte.ts` |
| hooks in the dataset switcher (`sessionHooks`, `copyDirty`, `saveCopy`, `takeCopy`, `readOnly`) | `src/lib/state/datasets.svelte.ts` |
| UI | `src/lib/ui/sessions/*` (RecentSessions, SessionsView, SaveState, SessionBanners, SessionBoot, SessionDeleteDialog, StorageBand, StartBand) |

Tests: `npm run test:sessions` (`scripts/test-sessions.mjs`).

## 1. What a session is

The datasets open together in one tab, the one in front, and per dataset its plot tabs and settings, the main plot,
the inspector tab, the open step, the workflow and the step panels' values the user touched. Not the selection: neither
drawn shapes and masks nor the Select tab's filter cards (the user's decision, 2026-12-29), so a resumed session starts
with an empty selection. A session begins when a dataset opens in the workspace with
none open (Open on Start, a view link's dataset, `?open=`); it closes when the last dataset is unloaded (the record
stays listed). Loads from Start never add to an old session. Sessions are kept until deleted; no automatic cleanup.

Off (no record, no UI): a Jupyter kernel backend, the viewer, a browser without storage. On a kernel the top bar keeps
`No restore points` and `?session=` shows `Can't resume on a Jupyter kernel · use Python in this browser`.

## 2. The record

One JSON document per session, written whole (`writeSession`, fixed key order), read with `readSession`:

```json
{
  "v": 1,
  "id": "s-<20 base32>",
  "name": "pbmc-12k", "name_auto": true,
  "created": "<ISO>", "updated": "<ISO>",
  "rev": 7,
  "device": "dv-<20 base32>",
  "app": "<sclab-web version>", "sclab": "<sclab version>",
  "datasets": ["<entry id>", ...],
  "front": "<entry id>",
  "refs": { "<entry id>": { "name": "...", "fp": "<lineage content_signature>|null", "source": { "kind": "file", "label": "pbmc-12k.h5ad" } | null } },
  "last_step": { "label": "UMAP", "dataset": "<entry id>", "at": "<ISO>" } | null,
  "ui": { "<entry id>": { "tabs": [...], "tab": "main"|<n>, "main": {...}|null, "inspector": "plot", "step": "umap", "workflow": "Standard", "values": {...} } },
  "sync": null,
  "local": { "places": { "<entry id>": "browser"|"folder" }, "folder": "<folder key>|null",
             "sources": { "<entry id>": { "folder": "lf-<20 base32>", "path": ["sub", "pbmc.h5ad"], "roles"?: {...} } } }
}
```

- `v`: schema version (`SESSION_V` = 1). A higher one is refused (`Saved by a newer sclab-web · reload to update`); one
  that can't be read is `Can't read this session` with Delete…. Unknown fields are dropped on read.
- `updated` is the spec's updated_at; `rev` counts writes; `device` is this browser's id (localStorage `sclab.device`).
- Datasets are referenced by entry id (`sclab.datasetRecords`, storage/records.ts) plus `refs`: a name, the content
  fingerprint and a source description (a label only: URLs lose user info, query and fragment).
- `ui` tabs and plots use the view links' plot format (`plotIn` / `genesIn`); result tabs keep their descriptor.
  Restored, what the data lacks falls back as a view link does, quietly: no toast (the log says `Not in this dataset: …`).
- `sync` is reserved (always null in phase 1). Local-only parts (stored-copy places, the folder key, the local
  references of datasets opened from a folder added on the Open page's This computer tab) live only in `local`; no
  session uses a Jupyter address in phase 1. `local.sources` is read back through `checkRef` (storage/localFolders.ts:
  a folder id, a path of plain names at most 32 deep); a bad one is dropped. The folder list itself is not part of a
  session (docs/contracts/open-folders.md).
- Never in a record: tokens, signed URLs or secrets. `writeSession` scrubs secret-named keys and URL queries
  (`scrub`, `plainLabel`); `findSecrets` lists what would leak and the test fails on any.

Steps since a dataset's last stored copy are kept on its dataset entry, not in the record: `DatasetEntry.pendingSteps`
(`{ steps: HistoryEntry[], sclab, from: 'copy' | 'source' }`; not in records exports), cleared when a copy is written.
`from` says what they follow. The entry also keeps the recipe from the source, `DatasetEntry.sourceSteps` (`{ steps,
sclab }`; not exported): each copy written adds the steps then pending (pending on the source: they are the whole
recipe), and pending resets. Offered on data from the copy: the pending steps; on data from the source (the copy lost:
Locate file…, Open source again, no copy): the recipe and then the pending steps, `Opened from the source · N steps to
replay`; no first copy is written while they are offered. Discard, or a new step that drops the offer, writes that
data's copy at once (no idle wait, no gap): the data as opened is the state. Discard of that offer clears both (Undo brings them back).
Steps that can't be offered (recorded on other data, the data has steps since, one that can't replay) are never
dropped: the entry keeps them untouched while that data is open, and a warning says `Steps not replayed · <why>`.
Recorded steps go only by Replay, Discard, a copy that holds them, or History moving on past an offer (spec §5).
Every way a dataset becomes current registers it (`sessionHooks.entered`: open, load, switch, merge, start
over); steps are noted only after that, so a load in progress never clears what is waiting.

**Revisions.** Each write is `rev + 1` of the record this tab read or last wrote. A write whose base revision is older
than the stored one is refused (`Not saved · another tab saved this session since`, Reload): the sync rule for later. Saves run
one at a time.

## 3. Ids

`s-` (sessions), `ds-` (new dataset copies) and `dv-` (devices) plus 20 lower-case Crockford base32 characters
(100 random bits, `crypto.getRandomValues`), made in the browser. Old copy ids `ds-<page>-<n>` are still read; a folder
copy's short name is a new id's first 8 characters.

## 4. The store

All access goes through `SessionStore` (`list`, `get`, `put`, `remove`):

| Adapter | Where | Used |
| --- | --- | --- |
| `OpfsSessionStore` | OPFS `sclab-sessions/<id>.json` | browsers with OPFS writable files |
| `LocalSessionStore` | localStorage `sclab.session.<id>` | no OPFS writes |
| `LocalSessionStore(memoryStorage())` | memory | the mock backend (fresh per load) |

Reset app state keeps sessions (`sclab.session.` and `sclab.device` are kept keys; OPFS stays); Reset app data deletes
them. Troubleshoot's count line names them (`2 sessions`).

## 5. Timings (`SESSION_TIMING`)

| What | When |
| --- | --- |
| the record | 1 s after any change (`RECORD_DEBOUNCE_MS`); at once when the page hides |
| a step's History entry | into its entry's `pendingSteps` as it succeeds |
| a dataset's first copy | at once, when Python is free after it opens in a session (no copy yet: a reload would have nothing to resume; the spec leaves this to dev) |
| the current dataset's copy | after 20 s without input or job (`COPY_IDLE_MS`), at most every 3 min (`COPY_GAP_MS`); at once after Start over, a cell-mask Keep / Drop / Label, or `Changed outside the app` (no replay can follow those); before a switch and on the last Unload (the switcher's own writes) |
| `Saving session…` | a write lasting over 2 s (`SAVING_SHOW_MS`) |

Data waiting for its layer roles (view only: no matrix to analyze yet) gets no copy, on Unload or a switch either, like
a view-only Zarr: it is reopened from its source. Its first copy is due once the step Layer roles has run.

A failed copy is retried after the next 20 s idle; one warning toast per failure kind (`Not enough browser storage ·
…` + Manage storage, the folder's texts + Allow access / Choose folder…, `Not saved · the disk is full`, `Not saved ·
<reason>` + Retry). Copies go through the worker's queue, so a step started during a write waits for it.

## 6. Resume

Resume (a Start row, the Sessions table, `?session=<id>`): this tab's session is saved and closed; the datasets with
stored copies become switcher rows; the front one loads (Datasets page Load: its progress on the row, on the boot
screen for `?session=`); its UI (the view: plot settings, tabs and panels) applies, with nothing selected; the address
gets `?session=<id>` (`history.replaceState`, the rest kept). The address loses it on close, on delete and when not found; Copy link drops it.

Steps in the entry but not in the data: the banner `N steps since the last save · …` (with `Recorded with sclab X · now
Y · results can differ` when sclab changed), Replay (one job `Replaying steps`, `session.replay` per step with the files
check; stopped: the reused toasts and the rest offered again) or Discard (Undo). The held UI applies after Replay or
Discard. A step run meanwhile drops the offer.

The front dataset loads once Python is ready and nothing is in the way (a `?session=` boot waits on the boot screen);
the Load is awaited end to end (`datasets.pick` → the copy's check → `switchTo` → current), so only an error of the
load itself fails a Resume; a load that didn't start says why (`Can't load <name> · Python not ready`), never "its
stored copy is gone" unless the copy is. Its UI state goes on the data once the load is over (never during it).

The way to the data of a failed front dataset (lost copy, no copy, source missing): `Open source again` only where the
source reopens (a URL, a server file, S3, a source this page still holds); a picked local file (not in the page after a
reload): `Locate file…` (the chooser; the same name and size opens it, another file asks `This file differs from the
original · use it anyway?` · Use it); else `Open…` (the chooser). Each acts at once or says why (blocked: `Can't load
<name> · <reason>`); the file opens linked to its entry into the same session. A failed Resume is not "open here": its
row's Delete… works, and deleting it lets it go.

A front dataset with no copy (a reload before its first) fails at once with its source's way: `Can't load <name> ·
no stored copy` + Open source again (a URL, a server file, S3), else `Can't load <name> · source file not found` +
Locate file… (a file) / Open…. While a failed Resume shows, its session is kept but never written; data opened by its
action goes into it (the steps recorded on the source offered: `Opened from the source · N steps to replay`), anything
else opened lets it go. The failed boot screen shows no "Ready" and offers Choose data, not Continue to data.

Records this app can't use stay listed on Start: `Saved by a newer sclab-web · reload to update` (Reload), `Can't read
this session` (Delete…); a name not readable shows as `Unnamed session`.

Failures (on the row or the boot screen): copy lost → `Open source again` / `Open…`; source missing → `Locate file…` /
`Open…`; else the load's error + Retry; and `Resume without it` when other datasets remain.

A dataset from a folder added on This computer (docs/contracts/open-folders.md): its local reference is put back on
its entry from `local.sources`; `Open source again` reads it from that folder (no dialog). A view-only Zarr front
dataset (no copy by design) reopens from its folder on Resume; its folder not connected: `<folder> needs your
permission again` + `Allow access` (in that click; then the Resume again), also on the boot screen of `?session=`.

## 7. One tab per session

`SessionLock`: the tab with a session open holds the Web Lock `sclab-session:<id>` (freed by the browser on close or
crash). Another tab finds it held (`ifAvailable`), opens it view only and writes nothing: no copy
(`datasets.readOnly`), no record, no dataset records (`records.frozen`), no Views (`views.locked`, Pin off with `Not
available in view only`); the View only switch locked with `In another tab`. It queues for the lock; granted means the first tab closed: `The other
tab closed` with Resume here: its data leaves without a write, the dataset records and the session are read again
from storage (the other tab's last writes), then it goes on as a Resume. Open a copy duplicates the open datasets (`<name> copy`) into a new session. A
BroadcastChannel `sclab-sessions` tells other tabs of opened / closed / saved / deleted so lists refresh. Without Web
Locks every tab holds its sessions.

## 8. Storage hints

`left` = quota − usage (`browserCopies`). Low: `left` < max(2 GB, 2 × the open datasets' stored size); full: a save
failed for room, or `left` < 1.1 × the next save; unknown quota or a folder: none (`storageHint`). Shown as a band on
Start (Recent sessions, else Stored datasets), as the Datasets toolbar's usage tail, and in the top bar's save state and
popover. Manage storage opens Datasets › Sessions by Size.

## 9. The user's answers (one constant each)

| Question | Answer | Constant |
| --- | --- | --- |
| Delete's "stored copies too" checkbox | off | `DELETE_COPIES_DEFAULT` (false) |
| "Unsaved changes" beside "Session saved" | not shown | `UNSAVED_BESIDE_SAVED` (false) |

**Filter cards are not part of a session** (the user's decision, 2026-12-29; it replaces the earlier answer, cards
restored switched off). Like drawn shapes they are neither saved nor restored. Records written before may still hold
`ui.<entry>.filters`: the field is dropped on read like any unknown field (no schema version change) and is gone at the
next save.

**"Unsaved changes"** (changed since opened or exported) is left out while the top bar says the session is saved (also
while a save runs): the switcher row shows the shape alone, the Datasets rows and dataset view drop the tag, the
Storage tab's copy line drops `· unsaved changes since`. It shows with `Session not saved` and where there is no session
(a Jupyter kernel, view only in a second tab). The warnings before data is lost (Unload, Remove, Delete session,
Reload, Shut down) keep their words. `Saved` on a dataset (exported) is unchanged.

## 10. Mock switches (`?backend=mock`)

`stored=N` (copies), `sessions=N` (over those copies), `pending=N` (the newest session's steps since its last save),
`held=1|closed` (the newest held by another tab / that tab closed), `quota=low|full`, `savefail=room|folder`,
`sessionfail=newer|unreadable|permission|source` (the newest session's Resume failure).

Full on Start (nothing open): the next save is the newest session's front dataset.

## 11. Not built in phase 1

- `Queued · after the save` on a step's strip (a step waits in the worker's queue without saying so).
- `Opened from the source · N steps to replay` after a lost copy: the full History isn't kept apart from the copy.
- Open a copy duplicates every open dataset at once (the spec: the others when first switched to).
- Datasets without a stored copy (opened from a source, unchanged) are not switcher rows after Resume; the front one
  reopens from its source.
- No `Loaded <name>` toast on Resume (`records.quiet` while its front dataset loads).
- `This computer only` tags (spec §10; the text changed from `This computer` by the open-folders spec §9, tooltip
  `Works on this computer only`; `SESSION_TEXT.thisComputer`).
