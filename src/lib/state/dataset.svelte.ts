// The open dataset: its source (kept so Stop can reopen it), summary, and the opening progress.
import type { DatasetSource, DatasetSummary } from '../backend';
import { runtime, toErrorInfo, type ErrorInfo } from './runtime.svelte';

export interface Opening {
  name: string;
  /** waiting for Python, or reading */
  waiting: boolean;
  startedAt: number;
  label: string;
  done?: number;
  total?: number;
  lastLine: string;
}

export function sourceName(src: DatasetSource): string {
  if (src.kind === 'file') return src.file.name;
  if (src.name) return src.name;
  const path = src.url.split(/[?#]/)[0];
  return path.split('/').filter(Boolean).pop() ?? src.url;
}

class Dataset {
  /** Source of the open dataset. Stop reopens it. */
  source = $state.raw<DatasetSource | null>(null);
  summary = $state.raw<DatasetSummary | null>(null);
  opening = $state<Opening | null>(null);
  error = $state<ErrorInfo | null>(null);

  /** Open a dataset: waits for Python, then reads it. Resolves with the summary. */
  async open(source: DatasetSource): Promise<DatasetSummary> {
    this.error = null;
    this.opening = { name: sourceName(source), waiting: runtime.status !== 'ready', startedAt: Date.now(), label: '', lastLine: '' };
    try {
      await runtime.whenReady();
      if (this.opening) {
        this.opening.waiting = false;
        this.opening.startedAt = Date.now();
      }
      const summary = await runtime.backend.call(
        'dataset.open',
        { source },
        {
          onEvent: (e) => {
            if (!this.opening) return;
            if (e.type === 'progress') {
              this.opening.label = e.label;
              this.opening.done = e.done;
              this.opening.total = e.total;
            } else if (e.type === 'log' && e.text.trim()) {
              this.opening.lastLine = e.text.trim().split('\n').pop() ?? '';
            }
          },
        },
      );
      this.source = source;
      this.summary = summary;
      return summary;
    } catch (e) {
      this.error = toErrorInfo(e);
      throw e;
    } finally {
      this.opening = null;
    }
  }

  /** Reopen the last source (after Stop restarted Python). */
  reopen(): Promise<DatasetSummary> {
    if (!this.source) return Promise.reject(new Error('No dataset to reopen'));
    return this.open(this.source);
  }
}

export const dataset = new Dataset();
