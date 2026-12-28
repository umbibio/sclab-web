# Browser storage: dataset copies, their records, lost data

Code: `src/lib/storage/copies.ts` (records, listing, strings), `src/lib/storage/backing.ts` (states, errors, probe,
fingerprint), `src/lib/state/datasets.svelte.ts`, `src/lib/state/browserCopies.svelte.ts`, the worker
(`backend/pyodide/worker.ts`). Tests: `npm run test:browser-storage`.

## Files (OPFS)

`sclab-datasets/<id>.h5ad` is a dataset's browser copy; `sclab-datasets/<id>.json` is its record. Ids are
`ds-<page>-<n>` (`<page>` is random per page load), so one page's copies never overwrite another's. Copies stay until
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
| `copy-lost` | its browser copy is gone | "Browser copy lost" · "Browser copy lost · open the source again" · "Open source again" (no source: "Open…") |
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
| Load | `Can't load <name> · its browser copy is gone` | Open source again / Open… |
| Load | `Can't load <name> · source file not found` | Locate file… |
| Merge | `Can't merge · <name>'s browser copy is gone` | Open source again / Open… |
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
