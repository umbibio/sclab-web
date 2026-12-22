# Settings › Troubleshoot

After Memory in the Settings sub-nav. Without a dataset, the start page's and Startup details' header link
"Troubleshoot" opens the same section in a dialog (not in the published viewer). Everything here is browser APIs: it
works when Python never started.

Code: `src/lib/troubleshoot.ts` (what is deleted and kept, the words), `src/lib/state/troubleshoot.svelte.ts`,
`src/lib/ui/settings/TroubleshootSection.svelte`, `TroubleshootDialog.svelte`. Tests: `npm run test:troubleshoot`.

Only names starting with `sclab` are touched (keys `sclab.`, `sclab-web.`, `sclab-web:`): the origin can be shared, as
on a Jupyter server's page. Nothing on a Jupyter server changes.

## Actions

| Button | Line under it | Confirm | Off when |
| --- | --- | --- | --- |
| Clear engine cache | Engine files download again on next start · 54 MB on this device | none; Settings › Storage's Clear and its toast | nothing stored, or a download runs (`Wait for the download to finish`) |
| Reset app state | Fixes a stuck app · keeps your data | light | never |
| Reset app data | Deletes everything this site stores in this browser | danger | a step runs or is queued (`Unavailable while a step runs · stop it or wait`) |

## What each clears and keeps

| | Clear engine cache | Reset app state | Reset app data |
| --- | --- | --- | --- |
| Cache Storage (engine and packages) | deleted | kept | deleted |
| OPFS: datasets, Files, restore points, start-over columns | kept | kept | deleted |
| Service worker (`coi-serviceworker.min.js`; registers again on load) | kept | unregistered | unregistered |
| IndexedDB `sclab…` (none today) | kept | kept | deleted |
| Preferences: theme, tips, preview features, views and filters of pages, remembered method choices, hidden notices, chosen workflow, packages at startup, R methods, server setup options, debug flags | kept | deleted | deleted |
| Saved workflows, genomes, gene shortcuts, pinned views | kept | kept | deleted |
| S3 connections and remembered keys | kept | kept | deleted |
| Remembered server address and token (a choice the user made) | kept | kept | deleted |
| This tab's kernel id (a reload reattaches) | kept | kept | deleted |
| Reload | no | yes | yes |

A new storage key is reset by Reset app state unless it is added to `KEPT_KEYS` or `KEPT_PREFIXES`.

A reload closes the datasets open in the browser (they open again from their source). A Jupyter kernel keeps its own.

## Confirms

**Reset app state?**
`Resets preferences and view choices · keeps datasets, files, restore points, workflows, genomes, server tokens and engine cache`
In the browser, when they apply: `The running step stops`; `pbmc-12k has unsaved changes · they're lost` or
`Open datasets close`. Buttons: Cancel, Reset app state.

**Reset app data?**
`Deletes everything this site stores in this browser · can't be undone`, then what is lost
(`3 datasets · 12 files · 1 restore point · 1.3 GB`, or `Nothing stored`; `Reading sizes…` meanwhile), sizes of
Datasets, Files, Restore points and Engine cache, `Preferences · workflows · genomes · S3 connections · server tokens`,
unsaved changes, and with a kernel `Jupyter server files aren't touched · the kernel keeps running`. Buttons: Cancel
(focused), Reset app data.

Reset app data first stops the browser's Python (it holds OPFS files) or disconnects from the kernel without shutting it
down. If something can't be deleted (another tab holds a file) there is no reload:
`Couldn't delete all browser data · close other tabs of the app, then Retry`, with Reload and Retry.
