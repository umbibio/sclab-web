// "Report a problem" (docs/contracts/report-problem.md): the report's text and payload, the size limit, redaction, the
// cooldown and the hand-off to the deploy's report page. Nothing is sent over the network here: the report goes to a
// page the deploy names (VITE_SCLAB_REPORT_URL), which checks and submits it. No state, no DOM: the window, storage and
// clock are passed in.
import { redact } from './storage/s3auth';

export const REPORT_URL_VAR = 'VITE_SCLAB_REPORT_URL';

/** the whole `sclab-report` message, as UTF-8 JSON */
export const REPORT_MAX_BYTES = 200_000;
/** the generated log, as a JSON string: the rest of REPORT_MAX_BYTES is left for the description and the app facts */
export const LOG_MAX_BYTES = 160_000;
export const DESCRIPTION_MIN = 10;
export const DESCRIPTION_MAX = 5_000;
export const TITLE_MAX = 100;
export const SEND_TIMEOUT_MS = 30_000;
export const COOLDOWN_MS = 60_000;
export const SENT_KEY = 'sclab.reportSentAt';
/** the URL fragment's name, for a page that can't keep its opener (cross-origin isolated) */
export const FRAGMENT_KEY = 'sclab-report';

export const REPORT_TEXT = {
  title: 'Report a problem',
  close: 'Close',
  what: 'What happened',
  placeholder: 'What you did · what you saw',
  include: 'Include session log',
  preview: 'Preview',
  warn: 'Logs can name datasets, files and genes · edit before sending',
  logLabel: 'Report log',
  titleLine: (t: string) => `Title · ${t}`,
  alsoSent: (app: ReportApp) => `Also sent · sclab-web ${app.version} · ${app.build} · ${app.backend} · ${app.browser} · ${app.os}`,
  loading: 'Collecting…',
  cut: 'Over 200 KB · oldest lines cut',
  secretsCut: 'Keys and tokens are cut from the report',
  copy: 'Copy report',
  copied: 'Report copied',
  copyBlocked: "Can't copy · clipboard blocked",
  send: 'Send report',
  short: `Send needs ${DESCRIPTION_MIN} characters under What happened`,
  waiting: 'Waiting for the report page…',
  sent: 'Passed to the report page · finish there',
  opened: 'Report page opened · finish there',
  blocked: 'Pop-up blocked · allow pop-ups or Copy report',
  timeout: 'No answer from the report page · Copy report instead',
  failed: "Can't reach the report page · Copy report instead",
  cooldown: 'Sent a moment ago · try again in a minute',
} as const;

export interface ReportApp {
  version: string;
  /** which address the build runs at (appVersion's kind): plain · live · pinned */
  build: string;
  /** pyodide · kernel · mock: never the server's name */
  backend: string;
  browser: string;
  os: string;
}

export interface Report {
  title: string;
  description: string;
  log: string;
  app: ReportApp;
}

export interface ReportMessage {
  type: 'sclab-report';
  v: 1;
  report: Report;
}

/** The session log before it is text: the environment lines, the dataset's line and the three lists, oldest first. */
export interface LogParts {
  head: string[];
  dataset: string;
  errors: string[];
  events: string[];
  output: string[];
}

// ---------------------------------------------------------------- the report address

/** The configured report page, or '' for anything but an absolute https URL without credentials. */
export function reportAddress(value: unknown): string {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!/^https:\/\//i.test(s)) return '';
  try {
    const u = new URL(s);
    return u.username || u.password ? '' : u.href;
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------- redaction

const URL_TOKEN = /([?&#]token=)(?!\[redacted\])[^&#\s"'<>]+/gi;

/** `redact` (presigned query values, the app's secrets), then any `token=` left in a URL (a kernel address typed or
 *  pasted, whose token the app never held). */
export const redactReport = (text: string, secrets: readonly string[] = []): string => redact(text, secrets).replace(URL_TOKEN, '$1…');

// ---------------------------------------------------------------- the log's text and the size limit

const encoder = new TextEncoder();
const bytes = (s: string): number => encoder.encode(s).length;
/** a string's size inside JSON (without the quotes) */
const jsonBytes = (s: string): number => bytes(JSON.stringify(s)) - 2;

const SECTIONS = [
  ['errors', 'Errors', '\n\n'],
  ['events', 'Events', '\n'],
  ['output', 'Output', '\n'],
] as const;
type SectionId = (typeof SECTIONS)[number][0];

/** Environment, then the lists under "## Errors (n)", "## Events (n)", "## Output (n)". `session` false: the
 *  environment only, without the dataset's name. */
export function composeLog(p: LogParts, session = true, cut: Partial<Record<SectionId, number>> = {}): string {
  if (!session) return `${p.head.join('\n')}\n`;
  const blocks = SECTIONS.map(([id, label, sep]) => {
    const n = cut[id] ?? 0;
    const kept = p[id].slice(n);
    const body = [...(n ? [`… ${n} earlier cut`] : []), ...kept].join(sep);
    return `## ${label} (${kept.length})\n${body || 'none'}`;
  });
  return [[...p.head, p.dataset].join('\n'), ...blocks].join('\n\n') + '\n';
}

const CUT_START = '… start cut (size limit)\n';

/** `text` cut from its start until it fits `max` bytes inside JSON. */
export function trimStart(text: string, max: number): { text: string; cut: boolean } {
  if (jsonBytes(text) <= max) return { text, cut: false };
  const room = max - jsonBytes(CUT_START);
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (jsonBytes(text.slice(mid)) <= room) hi = mid;
    else lo = mid + 1;
  }
  // not in the middle of a surrogate pair
  const c = text.charCodeAt(lo);
  if (c >= 0xdc00 && c <= 0xdfff) lo++;
  return { text: CUT_START + text.slice(lo), cut: true };
}

/** The log's text within `max`: the oldest lines go, output's first, then events', then errors'. */
export function fitLog(p: LogParts, session = true, max = LOG_MAX_BYTES): { text: string; cut: boolean } {
  const full = composeLog(p, session);
  let total = jsonBytes(full);
  if (total <= max) return { text: full, cut: false };
  const cut: Partial<Record<SectionId, number>> = {};
  if (session) {
    // room for the three "… n earlier cut" lines
    const room = max - 200;
    for (const id of ['output', 'events', 'errors'] as const) {
      const sep = id === 'errors' ? 4 : 2;
      let i = 0;
      while (total > room && i < p[id].length) total -= jsonBytes(p[id][i++]) + sep;
      cut[id] = i;
    }
  }
  return { text: trimStart(composeLog(p, session, cut), max).text, cut: true };
}

// ---------------------------------------------------------------- the payload

/** The description's first line, short enough for a title. */
export function titleOf(description: string): string {
  const line = description.trim().split('\n')[0].trim();
  const chars = [...line];
  return chars.length > TITLE_MAX ? `${chars.slice(0, TITLE_MAX - 1).join('')}…` : line;
}

/** "Firefox 131" and "Linux" from a user agent: names and major versions only. */
export function clientInfo(ua: string): { browser: string; os: string } {
  const found = (
    [
      ['Edge', /Edg(?:e|A|iOS)?\/(\d+)/],
      ['Opera', /OPR\/(\d+)/],
      ['Firefox', /(?:Firefox|FxiOS)\/(\d+)/],
      ['Chrome', /(?:Chrome|CriOS|Chromium)\/(\d+)/],
      ['Safari', /Version\/(\d+)[\d.]*.*Safari\//],
    ] as const
  ).find(([, re]) => re.test(ua));
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad|iPod/.test(ua)
        ? 'iOS'
        : /CrOS/.test(ua)
          ? 'ChromeOS'
          : /Mac OS X|Macintosh/.test(ua)
            ? 'macOS'
            : /Linux/.test(ua)
              ? 'Linux'
              : 'unknown';
  return { browser: found ? `${found[0]} ${found[1].exec(ua)![1]}` : 'unknown', os };
}

/** The message for the report page: title, description and log redacted, the log cut from its start to fit. */
export function buildMessage(o: { description: string; log: string; app: ReportApp; secrets?: readonly string[] }): { message: ReportMessage; cut: boolean } {
  const clean = (s: string) => redactReport(s, o.secrets);
  const description = clean(o.description.trim()).slice(0, DESCRIPTION_MAX);
  const message: ReportMessage = { type: 'sclab-report', v: 1, report: { title: titleOf(description), description, log: '', app: o.app } };
  const log = trimStart(clean(o.log), REPORT_MAX_BYTES - bytes(JSON.stringify(message)));
  message.report.log = log.text;
  return { message, cut: log.cut };
}

/** What Copy report puts on the clipboard. */
export const reportText = (r: Report): string => [r.title, r.description, r.log].filter(Boolean).join('\n\n');

// ---------------------------------------------------------------- cooldown

type Store = Pick<Storage, 'getItem' | 'setItem'>;

export function coolingDown(store: Store | null, now: number): boolean {
  try {
    const at = Number(store?.getItem(SENT_KEY) ?? NaN);
    return now - at >= 0 && now - at < COOLDOWN_MS;
  } catch {
    return false;
  }
}

export function markSent(store: Store | null, now: number): void {
  try {
    store?.setItem(SENT_KEY, String(now));
  } catch {
    /* storage refused: the dialog still allows one send per opening */
  }
}

// ---------------------------------------------------------------- the hand-off to the report page

/** What sending needs of `window`. */
export interface ReportWindow {
  readonly crossOriginIsolated?: boolean;
  open(url: string, target: string): unknown;
  addEventListener(type: 'message', fn: (e: MessageEvent) => void): void;
  removeEventListener(type: 'message', fn: (e: MessageEvent) => void): void;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: never): void;
}

/** posted: the page asked and got the message · opened: the message went in the page's URL fragment · blocked: no window
 *  · timeout: the page never said ready · failed: it couldn't be opened or posted to · canceled: the dialog closed. */
export type SendResult = 'posted' | 'opened' | 'blocked' | 'timeout' | 'failed' | 'canceled';

/** The report page's URL with the message in its fragment: base64url of the UTF-8 JSON. */
export function fragmentUrl(address: string, message: ReportMessage): string {
  const data = encoder.encode(JSON.stringify(message));
  let bin = '';
  for (let i = 0; i < data.length; i += 0x8000) bin += String.fromCharCode(...data.subarray(i, i + 0x8000));
  const u = new URL(address);
  u.hash = `${FRAGMENT_KEY}=${btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
  return u.href;
}

/**
 * Open the report page and hand it the message. Call it straight from the click (the pop-up needs the user gesture).
 *
 * A cross-origin isolated page (Cross-Origin-Opener-Policy: same-origin) loses its link to a window of another origin,
 * so no message can pass: the report goes in the URL fragment, which the browser doesn't send to the server. Otherwise
 * the handshake: the page posts `sclab-report-ready`, and the message goes to that window at that origin only.
 */
export function sendReport(address: string, message: ReportMessage, win: ReportWindow, timeoutMs = SEND_TIMEOUT_MS): { result: Promise<SendResult>; cancel: () => void } {
  const done = (r: SendResult) => ({ result: Promise.resolve(r), cancel: () => {} });
  const origin = new URL(address).origin;

  if (win.crossOriginIsolated) {
    try {
      return done(win.open(fragmentUrl(address, message), '_blank') ? 'opened' : 'blocked');
    } catch {
      return done('failed');
    }
  }

  let popup: unknown = null;
  let finish: (r: SendResult) => void = () => {};
  const result = new Promise<SendResult>((resolve) => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== origin || !popup || e.source !== popup) return;
      const d = e.data as { type?: unknown; v?: unknown } | null;
      if (d?.type !== 'sclab-report-ready' || d.v !== 1) return;
      try {
        (popup as Window).postMessage(message, origin);
        finish('posted');
      } catch {
        finish('failed');
      }
    };
    const timer = win.setTimeout(() => finish('timeout'), timeoutMs);
    finish = (r) => {
      finish = () => {};
      win.removeEventListener('message', onMessage);
      win.clearTimeout(timer as never);
      resolve(r);
    };
    // listening before the window opens
    win.addEventListener('message', onMessage);
    try {
      popup = win.open(address, '_blank');
      if (!popup) finish('blocked');
    } catch {
      finish('failed');
    }
  });
  return { result, cancel: () => finish('canceled') };
}
