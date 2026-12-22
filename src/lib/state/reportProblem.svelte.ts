// The "Report a problem" dialog (ui/common/ReportDialog.svelte; docs/contracts/report-problem.md): the description, the
// log as the user sees and edits it, Copy report and, with a report address configured, Send report.
import {
  buildMessage,
  coolingDown,
  clientInfo,
  DESCRIPTION_MIN,
  fitLog,
  markSent,
  redactReport,
  REPORT_TEXT,
  reportAddress,
  reportText,
  sendReport,
  type LogParts,
  type ReportApp,
  type ReportWindow,
} from '../reportProblem';
import { logParts, reportSecrets } from '../ui/history/bugReport';
import { appVersion } from './appVersion.svelte';
import { runtime } from './runtime.svelte';
import { toasts } from './toasts.svelte';

export type SendState = 'idle' | 'waiting' | 'sent' | 'opened' | 'blocked' | 'timeout' | 'failed' | 'cooldown';

function session(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

class ReportProblem {
  open = $state(false);
  description = $state('');
  includeLog = $state(true);
  /** collected when the dialog opens */
  parts = $state.raw<LogParts | null>(null);
  /** the user's edits of the log, with and without the session log: unticking the box keeps both */
  edits = $state<{ session: string | null; env: string | null }>({ session: null, env: null });
  send = $state<SendState>('idle');
  /** the deploy's report page; '' hides Send report */
  address = $state(reportAddress(import.meta.env.VITE_SCLAB_REPORT_URL));
  /** tests replace it */
  win: ReportWindow | null = null;
  private opening = 0;
  private cancelSend: () => void = () => {};

  show() {
    this.cancelSend();
    this.description = '';
    this.includeLog = true;
    this.parts = null;
    this.edits = { session: null, env: null };
    this.send = 'idle';
    this.open = true;
    const mine = ++this.opening;
    void logParts().then((p) => {
      if (mine === this.opening) this.parts = p;
    });
  }

  close() {
    this.opening++;
    this.cancelSend();
    this.open = false;
  }

  private fitted = $derived(this.parts ? fitLog(this.parts, this.includeLog) : null);

  /** the log as shown, and as sent */
  get log(): string {
    return (this.includeLog ? this.edits.session : this.edits.env) ?? this.fitted?.text ?? '';
  }

  edit(text: string) {
    if (this.includeLog) this.edits.session = text;
    else this.edits.env = text;
  }

  get app(): ReportApp {
    const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
    return { version: appVersion.current, build: appVersion.kind, backend: runtime.backend.kind, ...clientInfo(ua) };
  }

  private built() {
    return buildMessage({ description: this.description, log: this.log, app: this.app, secrets: reportSecrets() });
  }

  private preview = $derived(this.parts ? this.built() : null);

  get title(): string {
    return this.preview?.message.report.title ?? '';
  }

  /** lines were cut to fit the size limit */
  get cut(): boolean {
    const edited = (this.includeLog ? this.edits.session : this.edits.env) !== null;
    return !!this.preview?.cut || (!edited && !!this.fitted?.cut);
  }

  /** the description holds a key or a token, which the report leaves out */
  get redacted(): boolean {
    const d = this.description.trim();
    return redactReport(d, reportSecrets()) !== d;
  }

  get ready(): boolean {
    return !!this.parts;
  }

  get longEnough(): boolean {
    return this.description.trim().length >= DESCRIPTION_MIN;
  }

  /** one send per opening */
  get canSend(): boolean {
    return !!this.address && this.ready && this.longEnough && this.send !== 'waiting' && this.send !== 'sent' && this.send !== 'opened';
  }

  async copy(): Promise<boolean> {
    if (!this.ready) return false;
    try {
      await navigator.clipboard.writeText(reportText(this.built().message.report));
      toasts.push('info', REPORT_TEXT.copied);
      return true;
    } catch {
      toasts.push('error', REPORT_TEXT.copyBlocked);
      return false;
    }
  }

  /** Straight from the click: nothing is awaited before the window opens. */
  async submit(): Promise<void> {
    if (!this.canSend) return;
    const store = session();
    if (coolingDown(store, Date.now())) {
      this.send = 'cooldown';
      return;
    }
    const mine = this.opening;
    this.send = 'waiting';
    const s = sendReport(this.address, this.built().message, this.win ?? (window as unknown as ReportWindow));
    this.cancelSend = s.cancel;
    const r = await s.result;
    if (r === 'posted' || r === 'opened') markSent(store, Date.now());
    if (mine !== this.opening || r === 'canceled') return;
    this.send = r === 'posted' ? 'sent' : r;
  }
}

export const reportProblem = new ReportProblem();
