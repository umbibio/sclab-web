// The reader's one error type. `code` says what kind of failure it is, for a caller that maps failures to states:
//   unreachable  the request failed (host down, offline, CORS: the browser can't tell which)
//   timeout      no complete answer within limits.timeoutMs
//   http         an HTTP status other than 200, 206, 404, 410 (`status`)
//   aborted      the caller's signal
//   refused      a guardrail said no: an address, a codec, a cap, the view's budget (`reason`)
//   malformed    the bytes are not what the metadata says (bad JSON, a short chunk, a checksum)
//   missing      a node the call needs is not in the store
export type ErrorCode = 'unreachable' | 'timeout' | 'http' | 'aborted' | 'refused' | 'malformed' | 'missing';

export type RefusalReason = 'address' | 'codec' | 'dtype' | 'shape' | 'chunk' | 'request-bytes' | 'decoded-bytes' | 'view-bytes' | 'requests' | 'chunks' | 'metadata-bytes' | 'categories' | 'string-bytes' | 'gene-cap' | 'redirect';

export class ZarrError extends Error {
  readonly code: ErrorCode;
  readonly status?: number;
  readonly reason?: RefusalReason;
  constructor(code: ErrorCode, message: string, extra: { status?: number; reason?: RefusalReason } = {}) {
    super(message);
    this.name = 'ZarrError';
    this.code = code;
    this.status = extra.status;
    this.reason = extra.reason;
  }
}

export const refused = (reason: RefusalReason, message: string) => new ZarrError('refused', message, { reason });
export const malformed = (message: string) => new ZarrError('malformed', message);

/** Whether a failure is the network's (worth a Retry) rather than the data's. */
export const isNetwork = (e: unknown): boolean => e instanceof ZarrError && (e.code === 'unreachable' || e.code === 'timeout' || e.code === 'http');
