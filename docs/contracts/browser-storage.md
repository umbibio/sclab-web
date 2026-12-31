# Browser storage: dataset copies, their records, lost data

Code: `src/lib/storage/copies.ts` (records, listing, strings), `src/lib/storage/backing.ts` (states, errors, probe,
fingerprint), `src/lib/state/datasets.svelte.ts`, `src/lib/state/browserCopies.svelte.ts`, the worker
(`backend/pyodide/worker.ts`). Tests: `npm run test:browser-storage`.

## Files (OPFS)

`sclab-datasets/<id>.h5ad` is a dataset's browser copy; `sclab-datasets/<id>.json` is its record. New ids are `ds-`
plus 20 lower-case base32 characters made in the browser (`newCopyId`, docs/contracts/sessions.md), unique across pages,
tabs and devices; copies of earlier versions keep their `ds-<page>-<n>` ids and are read as before. Copies stay until
Remove or Delete (Unload keeps the copy): opening the first dataset of a page no longer deletes the copies of earlier pages.

```json
{ "v": 1, "id": "ds-k3f9qa-d1", "name": "pbmc", "n_obs": 3000, "n_vars": 2000, "bytes": 12345,
  "saved_at": "2026-12-20T14:02:00.000Z", "source": { "kind": "file", "label": "pbmc.h5ad" } }
```

- `source` is left out for a dataset without one (a merge). `kind` is `DatasetSource.kind`; `label` is its name, never a
  full URL or a key; `format: "zarr"` for a URL holding a Zarr store (its name may lack `.zarr`), so the generated code
  of the copy read back says `format="zarr"` (a `dir` is always one).
- Written by `snapshot.save` / `snapshot.copy` (`meta`). The old record is removed before the data is replaced; a failed
  write removes the partial copy. Writing the record is best effort.
- `snapshot.annotate` changes `name` / `source` (rename, a new source); with `meta` it writes the record of a copy that
  has none (a copy stored before records), `saved_at` the file's.
- `snapshot.delete` removes the record with the copy.

## Listing

`listStoredCopies()` returns `{copies, persisted, usage_bytes, quota_bytes}`. Every `.h5ad` in the folder is a copy, the
newest first; without a readable record: `name`, `n_obs`, `n_vars` null, `saved_at` the file's lastModified. A record
without its file is ignored. It creates no folder and throws when storage can't be read. The mock backend answers with
its own copies (`Backend.storedCopies`).

`requestPersistent()` (`state/storagePersist.svelte.ts`) calls `navigator.storage.persist()`. It is also asked once per
profile after the first copy is saved (`sclab.persistAskedOnSave`), besides the ask after boot.

## Backing states

`DsRecord.backing`:

| State | Meaning | Tag · status line · action |
| --- | --- | --- |
| `ok` | in memory, in storage, or readable | |
| `copy-lost` | its stored copy is gone | "Stored copy lost" · "Stored copy lost · open the source again" · "Open source again" (no source: "Open…") |
| `source-missing` | a picked file or folder can't be read (moved, deleted, rewritten) | "Source file not found" · "Source file not found · locate it" · "Locate file…" (a folder: "Open…") |

Checked when Python starts or restarts, when the Datasets page opens, and for the dataset concerned on Open, Load and
Merge. A URL or a server file is not probed. The current dataset is in memory: a lost copy of it is written again when
it leaves.

A `copy-lost` record keeps `copy`, so nothing reads its source in its place without being asked.

## Errors

The worker's `CopyLost` and `SourceMissing` (and `NotFoundError` / `NotReadableError`) become the texts below; the
browser's own words go to the log only.

| When | Text | Action |
| --- | --- | --- |
| Load | `Can't load <name> · its stored copy is gone` | Open source again / Open… |
| Load | `Can't load <name> · source file not found` | Locate file… |
| Merge | `Can't merge · <name>'s stored copy is gone` | Open source again / Open… |
| Merge | `Can't merge · <name>'s source file isn't found` | Locate file… |

A merge checks every input before it reads any. "Open source again" there reads that input from its source for the
merge; the current dataset stays.

"Locate file…" links a file with the same fingerprint at once (`Linked <file>`); another one asks "This file differs
from the original · use it anyway?" (Cancel / Use it). The fingerprint is taken when the file is opened: size and
SHA-256 of the file, or of 16 parts of 1 MB for a file over 16 MB.

## On the Datasets page

The "In this browser" section is gone (docs/contracts/datasets-page.md): every browser copy is an entry of the
Datasets page's list (Stored when not loaded); copies stored before the records are migrated on the page's storage
read. Unload keeps the last saved browser copy (the dataset becomes Stored); Delete browser copy (Storage tab) and
Remove from list… delete it. The usage line ("4 stored · 2.9 GB of 10.9 GB", "Keep them") is in the page's toolbar,
the Storage tab and Settings → Storage.

## In a folder

Mockups HANDOFF "Storage in a folder on this computer". Code: `src/lib/storage/place.ts` (the two places, the active
root, the marker, safe names), `storage/folderCopies.ts` (copies and records in the folder), `storage/moves.ts`,
`storage/library.ts` (layout `flat`), `state/storagePlace.svelte.ts`; the worker reads and writes through the root.
Tests: `npm run test:storage-folder`; `npm run smoke` mirrors the worker's folder path on Pyodide.

Two places: browser storage (the layout above, unchanged) and one folder the user picked (File System Access API,
`showDirectoryPicker`, Chromium on a computer). The active one gets new saves, copies, restore points, Start over's
kept columns and Files; a copy already stored is updated where it is (no silent moves). Settings, views, pins, the
folder's handle (IndexedDB `sclab-storage-place`) and the Python package cache stay in the browser. Not shown on hub or
kernel setups.

```
<picked folder>/sclab/
  sclab-storage.json                {"v":1,"created":"…"}
  datasets/<name> (<short id>).h5ad a copy (uncompressed, as in OPFS)
  datasets/<name> (<short id>).json its record: the OPFS record plus "mtime" (the file's modified time)
  files.json                        the Files library's index (relative names)
  files/<original name>             a name taken gets " (2)"
  snapshots/<id>.h5ad               the restore point
  snapshots/start-over/<id>.h5      Start over's kept columns
```

- The app writes only inside a `sclab/` that holds `sclab-storage.json` (checked before the first use of each handle);
  a picked folder holding the marker is used directly; a `sclab/` without it is refused with nothing written.
- The short id is the id's page-local part (`d1` of `ds-k3f9qa-d1`), the longer one when another copy uses it. Names are
  safe on every OS (characters illegal on Windows or macOS become `-`, reserved names get `-`, at most 150 bytes).
- The record maps a file to its id. A `.h5ad` without one is a file dropped there by hand (id `file-<stem>`); its record
  is written on its first Load with `adopted: true`. sclab never writes over, renames or deletes an adopted file: its
  Load goes through the loader (the size and memory checks of opening a file), a save writes a new copy of sclab's,
  Remove from list drops only its record (`snapshot.delete` `record_only`), Delete stored copy is not offered, a move
  copies it and leaves the original (`<name> left in <folder>`). A size or modified time other than the record's:
  `Changed outside sclab`; Load updates the record. Its entry keeps the folder's name as it was first seen
  (`addedOutside`, at most 200 characters), also on the entry of a copy of it in the other place: with no source of its
  own, the Source on the Summary and Storage tabs stays `Added to <folder> outside sclab` across moves, copies and Stop using. A copy is deleted only when a record of sclab's (not adopted) names
  it; restore points and kept columns only by their own name patterns; Clear removes only the files `files.json` names,
  one file at a time (never a folder, never recursively, never a name another entry uses).
- Folder content is untrusted: every record and `files.json` entry is checked (types, lengths, counts, a 64-hex
  fingerprint, a stored name that is one plain name), `.json` reads stop at 1 MB. A bad one is skipped and named
  (`<name> couldn't be read`, Settings) and written back as it was; it never hides the folder or turns it Not found.
  An unreadable `files.json` lists nothing and is never written over. A file moved into a library is hashed again from
  its bytes. Names are compared NFC + lower case (`Markers.csv` takes `markers.csv`).
- Writes use `createWritable` (a swap file: the old file stays on failure) a slice at a time from MEMFS; reads stream
  the File into MEMFS a slice at a time. A new copy's record is written after its file; a failed write keeps the old
  record and removes a file it created (no 0-byte debris). Folder → browser copies stream into OPFS after a quota check.
- Moves run on the page, item by item (each copy checked by size and fingerprint before its old one is deleted; a
  fingerprint that can't be read is a mismatch). A place that already holds the id is never written over: the same save
  (size and `saved_at`) deletes only the source; another save leaves both, with the note
  `<name> left in <place> · another copy in <place>`. Counts are datasets; files and restore points move along.
- One writer: during a move the page holds every storage call to the worker (saves, loads, steps, Files, merges,
  S3 saves; `storage/lock.ts`) and the move waits for calls already under way.
- Both places may hold a copy of one id: the list shows both, each with its place, and every call for a copy names its
  place (`place` on `snapshot.save`/`restore`/`delete`/`annotate`/`export`, `merge.stage`'s `snapshot_place`,
  `snapshot.copy`'s `from_place`/`place`, `s3.save`'s `copy.place`); the worker never sends a folder copy's call to
  browser storage. A folder copy's save asks for the folder even while browser storage is active. "Clear browser
  files" clears only browser storage's library.
- Later visits: `queryPermission` at start (no prompt); `requestPermission` only in a click (Allow access, Load of a
  folder copy, a save into the folder). While the folder can't be read, its entries keep their records (`Not connected`,
  `Folder not found`), never `Stored copy lost`; the worker gets no handle and the folder stays the active place, so a
  save fails (`Not saved · <folder> isn't allowed`) instead of going to the browser.
- Entries carry `copy.place: 'folder'` and `copy.folder` (the marker's `created`); another folder's entries are not
  listed (Stop using; choosing that folder again brings them back).
- Testing in a browser: `showDirectoryPicker` needs a real gesture; a test can replace `window.showDirectoryPicker`
  (an OPFS subfolder stands in for the folder). On the dev server only, also: `window.__sclabPickFolder` (an
  async function returning a directory handle, e.g. an OPFS subfolder), `window.__sclabFolderAccess` (`granted`,
  `prompt`, `denied`: what queryPermission answers) and `window.__sclabFolderRequest` (requestPermission's answer).

## Folders added on the Open page

Mockups spec `open-folders.md` (2026-12-30); the tab: docs/contracts/open-folders.md. Code: `src/lib/storage/localFolders.ts`
(names, references, listing, the store), `state/localFolders.svelte.ts`. Tests: `npm run test:open-folders`.

- The Open page's This computer tab reads folders the user added with the browser's folder picker
  (`showDirectoryPicker`, `mode: 'read'`). Read only: nothing is ever written there.
- Their handles are kept in IndexedDB `sclab-local-folders` (store `folders`, key `id`), apart from the storage
  folder's (`sclab-storage-place`): `{id: "lf-<20 base32>", handle, name, added, used}`. Reset app data deletes it with
  every `sclab-*` database. The view (folder, path, sort, Datasets only) is in localStorage `sclab-folders-view`, the
  tab last used per backend in `sclab-picker-tab`.
- Permission: at start only `queryPermission({mode: 'read'})`; `requestPermission` only inside a click (Allow access,
  a Not connected row, Open source again, Resume). A granted folder whose read fails with NotFoundError is Folder not
  found (Choose folder… keeps its id, so its datasets find it again).
- The storage folder (Settings › Storage, `sclab/`) is never one of these: adding it or a folder inside it is refused
  (`isSameEntry` / `resolve`); inside an added folder its row is off, tagged `Storage folder`.
- A dataset opened from one keeps a local reference on its entry (`source.local = {folder, path, roles?}`; a 10x mtx
  set's roles are its file names) and in its sessions' `local.sources`. Export records drops it; no sync carries it.
- Folder content is untrusted: a listed name is used only when it is one plain name (not empty, `.` or `..`, no `/`,
  `\` or NUL, at most 255 bytes); others are skipped (the log says how many). Names are shown without control and
  direction-override characters (the type still comes from the real name). Hidden names (`.…`, Thumbs.db,
  desktop.ini) are left out. A listing stops at 50,000 items, a subfolder's look inside at 500, a Zarr store at
  1,000,000 files and 32 levels; Zarr metadata reads stop at 1 MB. A stored reference (entry, session, kept view) is
  read back through `checkRef`: a folder id of the right form, a path of plain names at most 32 deep, roles of plain
  names; anything else is dropped.
