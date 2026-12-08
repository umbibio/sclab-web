// Jupyter messages on the kernel WebSocket (/api/kernels/<id>/channels, no subprotocol: the default framing every
// Jupyter Server speaks). A message without buffers is one JSON text frame; one with buffers is a binary frame:
//
//   uint32 BE  n            parts: 1 (the JSON message) + the number of buffers
//   uint32 BE  offsets[n]   byte offset of each part from the frame's start
//   ...        the UTF-8 JSON (with `channel`), then each buffer
//
// (@jupyterlab/services serialize.ts, the "legacy" protocol.) Message protocol v5.3.

export type Channel = 'shell' | 'iopub' | 'stdin' | 'control';

export interface MsgHeader {
  msg_id: string;
  msg_type: string;
  session: string;
  username: string;
  date: string;
  version: string;
}

export interface JupyterMessage<C = Record<string, unknown>> {
  channel: Channel;
  header: MsgHeader;
  /** {} when it answers nothing */
  parent_header: Partial<MsgHeader>;
  metadata: Record<string, unknown>;
  content: C;
  buffers?: DataView[];
}

export const PROTOCOL_VERSION = '5.3';

/** A random id; crypto.randomUUID needs a secure context, getRandomValues doesn't (a page on http://<lan-ip>). */
export function uuid(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function makeMessage<C>(channel: Channel, msgType: string, content: C, session: string, buffers?: ArrayBufferView[]): JupyterMessage<C> & { out?: ArrayBufferView[] } {
  return {
    channel,
    header: { msg_id: uuid(), msg_type: msgType, session, username: 'sclab-web', date: new Date().toISOString(), version: PROTOCOL_VERSION },
    parent_header: {},
    metadata: {},
    content,
    ...(buffers?.length ? { out: buffers } : {}),
  };
}

const enc = new TextEncoder();
const dec = new TextDecoder();

/** A message to send: a text frame, or a binary frame when it has buffers (`out`). */
export function encodeMessage(msg: JupyterMessage<unknown> & { out?: ArrayBufferView[] }): string | ArrayBuffer {
  const { out, buffers: _ignored, ...rest } = msg;
  const json = JSON.stringify(rest);
  if (!out?.length) return json;
  const parts: Uint8Array[] = [enc.encode(json), ...out.map((b) => new Uint8Array(b.buffer, b.byteOffset, b.byteLength))];
  const n = parts.length;
  const offsets: number[] = [];
  let at = 4 * (n + 1);
  for (const p of parts) {
    offsets.push(at);
    at += p.byteLength;
  }
  const frame = new Uint8Array(at);
  const view = new DataView(frame.buffer);
  view.setUint32(0, n);
  offsets.forEach((o, i) => view.setUint32(4 * (i + 1), o));
  parts.forEach((p, i) => frame.set(p, offsets[i]));
  return frame.buffer;
}

/** A received frame. Buffers are DataViews over their own ArrayBuffers (offset 0, so any typed array fits). */
export function decodeMessage(data: string | ArrayBuffer): JupyterMessage {
  if (typeof data === 'string') {
    const msg = JSON.parse(data) as JupyterMessage;
    msg.buffers = [];
    return msg;
  }
  const view = new DataView(data);
  const n = view.getUint32(0);
  if (n < 1 || 4 * (n + 1) > data.byteLength) throw new Error('Invalid kernel message frame');
  const offsets = Array.from({ length: n }, (_, i) => view.getUint32(4 * (i + 1)));
  const end = (i: number) => (i + 1 < n ? offsets[i + 1] : data.byteLength);
  const msg = JSON.parse(dec.decode(new Uint8Array(data, offsets[0], end(0) - offsets[0]))) as JupyterMessage;
  msg.buffers = [];
  for (let i = 1; i < n; i++) msg.buffers.push(new DataView(data.slice(offsets[i], end(i))));
  return msg;
}
