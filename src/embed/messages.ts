// postMessage between the embed and its host page (SPEC.md §2.9). All are {sclab: 1, type, …}. The embed reads its
// parent window's messages only, and only these shapes; every field is checked like a URL parameter and nothing in a
// message is ever run or rendered as HTML. Pure: tested by scripts/test-embed.mjs.
import { cleanParams, type Params, type Plot } from './params';

export type HostMessage =
  | { type: 'host'; modal: true }
  | { type: 'frame'; state: 'inline' | 'modal'; focus: boolean }
  | { type: 'set'; params: Params }
  | { type: 'get' };

export type EmbedMessage =
  | { type: 'hello' }
  | { type: 'enlarge' }
  | { type: 'close' }
  | { type: 'ready'; host: string; cells: number; genes: number | null; copy: 'labels' | 'genes'; plots: Plot[] }
  | { type: 'view'; params: Params; view: string }
  | { type: 'error'; code: string; status?: number }
  | { type: 'height'; height: number };

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/** A host's message, or null for anything that is not exactly one of the shapes above. */
export function parseHostMessage(data: unknown): HostMessage | null {
  if (!isPlain(data) || data.sclab !== 1 || typeof data.type !== 'string') return null;
  switch (data.type) {
    case 'host':
      return data.modal === true ? { type: 'host', modal: true } : null;
    case 'frame':
      if (data.state !== 'inline' && data.state !== 'modal') return null;
      if (data.focus !== undefined && typeof data.focus !== 'boolean') return null;
      return { type: 'frame', state: data.state, focus: data.focus === true };
    case 'set': {
      if (!isPlain(data.params)) return null;
      return { type: 'set', params: cleanParams(data.params) };
    }
    case 'get':
      return { type: 'get' };
    default:
      return null;
  }
}

/** Whether a message event may be read: from the parent window, and only when there is one. */
export function fromParent(ev: { source: unknown }, self: Window): boolean {
  return self.parent !== self && ev.source === self.parent;
}

/** Post to the parent (target `*`: nothing in a message is secret, SPEC §2.9). */
export function post(self: Window, m: EmbedMessage) {
  if (self.parent === self) return;
  self.parent.postMessage({ sclab: 1, ...m }, '*');
}
