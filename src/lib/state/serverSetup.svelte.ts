// "Set up a local server" (docs/contracts/server-setup.md): the dialog's options (remembered in browser storage), the
// commands they give, and Connect with the address the server prints. The pasted line (with its token) stays in the
// dialog's field: this store keeps only the host and whether a token was found; the token goes straight to the
// connection (kernelUi.connect, not remembered on this device), as the Kernel connect form does.
import { checkOptions, DEFAULT_DATA_DIR, DEFAULT_PORT, EXTRAS, parsePlugins, parseServerLine, serverCommands, type ServerCommands, type ServerOptions, type ServerOs, type SclabExtra } from '../serverSetup';
import { kernelUi } from './kernel.svelte';

export const SERVER_SETUP_KEY = 'sclab-web:server-setup';

export const SETUP_TEXT = {
  open: 'Set up a local server',
  title: 'Set up a local server',
  subtitle: 'Runs on your computer · this page only shows the commands',
  system: 'System',
  unix: 'macOS / Linux',
  windows: 'Windows',
  features: 'Features',
  noR: "Methods that need R aren't included",
  lab: 'JupyterLab',
  labNote: 'JupyterLab · notebooks next to the app',
  plugins: 'Plugins',
  pluginsPlaceholder: 'sclab-scbamqc',
  pluginsHint: 'Package names, separated by spaces',
  dataDir: 'Data folder',
  dataDirHint: 'The server reads and saves files here',
  port: 'Port',
  install: 'Install',
  installNote: 'Run once · run again to update',
  start: 'Start',
  startNote: 'Run each time you use sclab',
  fix: 'Fix the options to see the commands',
  copy: 'Copy',
  copied: 'Copied',
  connect: 'Connect',
  connectNote: 'Paste the address the server prints',
  pastePlaceholder: 'http://127.0.0.1:8888/lab?token=…',
  tokenFound: (host: string) => `${host} · token found`,
  noAddress: 'No address found · paste the line that starts with http',
  noToken: 'No token in this line · paste the whole line',
} as const;

/** What each sclab extra enables (sclab's own words, pins.ts `uses`, for an extra without one here). */
export const EXTRA_NOTES: Record<string, string> = {
  bbknn: 'Batch correction · BBKNN in Neighbors',
  de: 'Pseudobulk DE · limma',
  'de-edger': 'Pseudobulk DE · edgeR',
  'de-deseq2': 'Pseudobulk DE · DESeq2',
  doublets: 'Doublet detection · scrublet',
  doubletdetection: 'Doublet detection · DoubletDetection',
  'scdblfinder-py': 'Doublet detection · scDblFinder',
};
/** The Features list's order: by workflow step (unknown extras after, in sclab's order). */
const LIST_ORDER = ['bbknn', 'doublets', 'doubletdetection', 'scdblfinder-py', 'de', 'de-edger', 'de-deseq2'];
export const listedExtras = (all: SclabExtra[] = EXTRAS): SclabExtra[] =>
  [...all].sort((a, b) => (LIST_ORDER.indexOf(a.name) + 1 || 99) - (LIST_ORDER.indexOf(b.name) + 1 || 99));
export const extraNote = (x: SclabExtra): string => EXTRA_NOTES[x.name] ?? x.uses;

/** The system this browser runs on: Windows, else macOS / Linux. */
export function detectOs(nav: { userAgentData?: { platform?: string }; platform?: string; userAgent?: string } | undefined = typeof navigator === 'undefined' ? undefined : navigator): ServerOs {
  const p = nav?.userAgentData?.platform || nav?.platform || nav?.userAgent || '';
  return /win/i.test(p) ? 'windows' : 'unix';
}

interface Saved {
  os: ServerOs;
  extras: string[];
  lab: boolean;
  plugins: string;
  dataDir: Record<ServerOs, string>;
  port: string;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function readSaved(): Partial<Saved> {
  try {
    const v = JSON.parse(storage()?.getItem(SERVER_SETUP_KEY) ?? 'null');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

const str = (v: unknown, d: string) => (typeof v === 'string' ? v : d);

/** The pasted line's facts without its token: the host and that a token is there, or what's wrong. */
export type PasteInfo = { host: string } | { error: string } | null;

export function pasteInfo(text: string): PasteInfo {
  const r = parseServerLine(text);
  if (r.ok) return { host: r.host };
  if (r.error === 'empty') return null;
  return { error: r.error === 'noaddress' ? SETUP_TEXT.noAddress : SETUP_TEXT.noToken };
}

class ServerSetup {
  open = $state(false);
  os = $state<ServerOs>('unix');
  extras = $state<string[]>([]);
  lab = $state(false);
  pluginsText = $state('');
  dataDirs = $state<Record<ServerOs, string>>({ ...DEFAULT_DATA_DIR });
  portText = $state(String(DEFAULT_PORT));
  /** Connect ran from this dialog: its result shows here */
  tried = $state(false);

  constructor() {
    this.load();
  }

  /** The options as remembered in browser storage (each falls back to its default). */
  load() {
    const s = readSaved();
    this.os = s.os === 'windows' || s.os === 'unix' ? s.os : detectOs();
    this.extras = Array.isArray(s.extras) ? s.extras.filter((x) => EXTRAS.some((e) => e.name === x)) : [];
    this.lab = s.lab === true;
    this.pluginsText = str(s.plugins, '');
    this.dataDirs = { unix: str(s.dataDir?.unix, DEFAULT_DATA_DIR.unix), windows: str(s.dataDir?.windows, DEFAULT_DATA_DIR.windows) };
    this.portText = str(s.port, String(DEFAULT_PORT));
  }

  private save() {
    const s: Saved = { os: this.os, extras: this.extras, lab: this.lab, plugins: this.pluginsText, dataDir: this.dataDirs, port: this.portText };
    try {
      storage()?.setItem(SERVER_SETUP_KEY, JSON.stringify(s));
    } catch {
      /* storage blocked: kept for this page only */
    }
  }

  setOs(os: ServerOs) {
    this.os = os;
    this.save();
  }
  setExtra(name: string, on: boolean) {
    const ordered = EXTRAS.map((e) => e.name);
    this.extras = ordered.filter((n) => (n === name ? on : this.extras.includes(n)));
    this.save();
  }
  setLab(on: boolean) {
    this.lab = on;
    this.save();
  }
  setPlugins(text: string) {
    this.pluginsText = text;
    this.save();
  }
  setDataDir(text: string) {
    this.dataDirs = { ...this.dataDirs, [this.os]: text };
    this.save();
  }
  setPort(text: string) {
    this.portText = text;
    this.save();
  }

  get dataDir(): string {
    return this.dataDirs[this.os];
  }

  get port(): number {
    return /^\s*\d+\s*$/.test(this.portText) ? Number(this.portText) : NaN;
  }

  get plugins() {
    return parsePlugins(this.pluginsText);
  }

  /** The page's origin and base URL (where the constraints file is served). */
  private page(): { origin: string; base?: string } {
    const origin = typeof location !== 'undefined' ? location.origin : '';
    const base = typeof document !== 'undefined' && document.baseURI ? document.baseURI : undefined;
    return { origin, ...(base && base.startsWith(`${origin}/`) ? { base } : {}) };
  }

  get options(): ServerOptions {
    return { os: this.os, extras: this.extras, lab: this.lab, plugins: this.plugins.names, dataDir: this.dataDir, port: this.port, ...this.page() };
  }

  /** The fields' errors (UI words); none: {}. */
  get errors(): { plugins?: string; dataDir?: string; port?: string; other?: string } {
    const e = checkOptions(this.options);
    const bad = this.plugins.bad[0];
    const out: { plugins?: string; dataDir?: string; port?: string; other?: string } = {};
    if (bad !== undefined) out.plugins = `Not a package name: ${bad}`;
    if (e.dataDir) out.dataDir = e.dataDir;
    if (e.port) out.port = e.port;
    if (e.origin || e.extras) out.other = e.origin || e.extras;
    return out;
  }

  /** The commands, or null while an option has an error. */
  get commands(): ServerCommands | null {
    if (Object.keys(this.errors).length) return null;
    try {
      return serverCommands(this.options);
    } catch {
      return null;
    }
  }

  show() {
    this.load();
    this.tried = false;
    if (!kernelUi.running) kernelUi.result = null;
    this.open = true;
  }

  close() {
    if (kernelUi.running) return;
    this.open = false;
    if (this.tried) kernelUi.result = null;
    this.tried = false;
  }

  /** Connect with the pasted line: the existing connection check (kernelUi.connect, not remembered); success closes
   *  the dialog. False: nothing usable in the line, or the connection failed (its result shows). */
  async connect(line: string): Promise<boolean> {
    const r = parseServerLine(line);
    if (!r.ok || kernelUi.running) return false;
    this.tried = true;
    const out = await kernelUi.connect(r.baseUrl, r.token, false);
    if (out?.ok) {
      this.open = false;
      this.tried = false;
      return true;
    }
    return false;
  }
}

export const serverSetup = new ServerSetup();
