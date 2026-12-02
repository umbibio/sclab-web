// The generated script (`session.code`): same text for the Code tab and the Script download.
// Cancelled and failed runs are left out by sclab's code generator; the app adds nothing.
import { runtime, toErrorInfo } from './runtime.svelte';

class Code {
  text = $state<string | null>(null);
  loading = $state(false);
  error = $state<string | null>(null);
  private seq = 0;

  /** Fetch the script for the open dataset. Resolves with the text, or null when it failed (see `error`). */
  async load(): Promise<string | null> {
    const n = ++this.seq;
    this.loading = true;
    this.error = null;
    try {
      const { code } = await runtime.backend.call('session.code', {});
      if (n === this.seq) this.text = code;
      return code;
    } catch (e) {
      const info = toErrorInfo(e);
      if (n === this.seq && info.type !== 'Stopped') this.error = `${info.type}: ${info.message.split('\n')[0]}`;
      return null;
    } finally {
      if (n === this.seq) this.loading = false;
    }
  }

  reset() {
    this.seq++;
    this.text = null;
    this.loading = false;
    this.error = null;
  }
}

export const code = new Code();
