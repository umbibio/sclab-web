// A replay stopped by a hosted file that isn't in Files (specs gene-aliases.md §6, "A hosted table missing from Files
// at replay"): "Replay stopped at Attach gene info · Ensembl 116 isn't in Files" with Download, which fetches that
// release (sha256 checked) into Files, then the replay goes on. Which files can be downloaded is the hosted code's to
// say: it registers a downloader per step (`replayDownloaders`); a file it can't fetch (not hosted any more, a dropped
// file) keeps the "Replay stopped at <step> · <file> missing" family. The three replays use it: a restore's
// (steps.svelte.ts), a backend switch's (backendSwitch.svelte.ts) and a session's (sessions.svelte.ts).
import type { Backend, DatasetSummary, HistoryEntry } from '../backend';
import { FILES_TEXT, replayRefusal } from '../files';
import { checkEntryFiles } from './files.svelte';
import { GENE_INFO_STEP, isGeneInfo } from './geneInfoStep';
import { missingRelease } from './geneInfoRecords';
import { log } from './log.svelte';
import { toErrorInfo } from './runtime.svelte';
import { toasts } from './toasts.svelte';

export const REPLAY_DL_TEXT = {
  notInFiles: (label: string, what: string) => `Replay stopped at ${label} · ${what} isn't in Files`,
  download: 'Download',
} as const;

/** The file a replay misses: the entry that names it, its name and fingerprint, and (Attach gene info) its release
 *  ("Ensembl 116", what the toast names). */
export interface ReplayMissing {
  entry: HistoryEntry;
  name: string;
  sha256: string | null;
  what: string;
}

/** A step's downloader: the download of `m` into Files (the replay goes on once it resolves; a throw is shown as
 *  "Can't download <what> · <detail>"), or null when it can't be fetched (not hosted any more): the replay then stops
 *  as for any missing file. */
export type ReplayDownloader = (m: ReplayMissing) => (() => Promise<void>) | null | Promise<(() => Promise<void>) | null>;

/** The downloaders, by step name (sclab's: 'attach_gene_info'). Empty here: the hosted gene info code fills
 *  `replayDownloaders[GENE_INFO_STEP]`. */
export const replayDownloaders: Record<string, ReplayDownloader> = {};

export interface ReplayDownload {
  what: string;
  download: () => Promise<void>;
}

/** The download offered for a replay stopped at entry `e` by a missing file; null when none (not a step with a
 *  downloader, the file changed rather than missing, no release on record, or the downloader can't fetch it). */
export async function replayDownloadFor(e: HistoryEntry, problem: { name: string; status: 'changed' | 'missing'; sha256?: string }): Promise<ReplayDownload | null> {
  if (problem.status !== 'missing' || !isGeneInfo(String(e.step ?? ''))) return null;
  const fn = replayDownloaders[GENE_INFO_STEP];
  if (!fn) return null;
  const what = missingRelease(e.params, problem.sha256 ?? null, problem.name);
  if (!what) return null;
  try {
    const download = await fn({ entry: e, name: problem.name, sha256: problem.sha256 ?? null, what });
    return download ? { what, download } : null;
  } catch (err) {
    log.error('replay download', toErrorInfo(err));
    return null;
  }
}

/** The toast: "Replay stopped at <label> · Ensembl 116 isn't in Files" with Download, which downloads, then calls
 *  `goOn` (the replay from the stopped entry). Stays up until acted on or closed. */
export function offerDownload(label: string, dl: ReplayDownload, goOn: () => Promise<void>): number {
  let busy = false;
  return toasts.push(
    'warning',
    REPLAY_DL_TEXT.notInFiles(label, dl.what),
    {
      label: REPLAY_DL_TEXT.download,
      run: () => {
        if (busy) return;
        busy = true;
        void (async () => {
          try {
            await dl.download();
          } catch (err) {
            const info = toErrorInfo(err);
            log.error(`replay download · ${dl.what}`, info);
            toasts.push('error', FILES_TEXT.cantDownload(dl.what, info.message.split('\n')[0] || info.type));
            return;
          } finally {
            busy = false;
          }
          await goOn();
        })();
      },
    },
    undefined,
    true,
  );
}

/** Replay `entries` on `b` after a Download: each entry's files checked as any replay does; another file not in Files
 *  offers Download again, any other stop says why. `done` gets the summary of the last entry replayed (null: none) —
 *  once, when the replay ends or stops. */
export async function replayGoOn(
  b: Backend,
  entries: HistoryEntry[],
  o: { label: (e: HistoryEntry) => string; map?: (e: HistoryEntry) => Promise<HistoryEntry> | HistoryEntry; done: (summary: DatasetSummary | null) => Promise<void> | void },
): Promise<void> {
  let summary: DatasetSummary | null = null;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const label = o.label(e);
    try {
      const fc = await checkEntryFiles(b, e);
      if (fc.problem) {
        await o.done(summary);
        const dl = await replayDownloadFor(e, fc.problem);
        if (dl) offerDownload(label, dl, () => replayGoOn(b, entries.slice(i), o));
        else toasts.push('warning', FILES_TEXT.replayStopped(label, fc.problem.name, fc.problem.status));
        return;
      }
      summary = await b.call('session.replay', { entries: [o.map ? await o.map(fc.entry) : fc.entry] });
    } catch (err) {
      const info = toErrorInfo(err);
      log.error(`session.replay · ${e.step}`, info);
      await o.done(summary);
      const why = replayRefusal(info.message);
      toasts.push('warning', FILES_TEXT.replayRefused(label, why ?? (info.message.split('\n')[0] || info.type)));
      return;
    }
  }
  await o.done(summary);
}
