// "Copy for bug report" and "Report a problem": environment, then the whole session log (errors, events, output).
// Redacted: S3 secrets and session tokens the app holds, the kernel token, any `token=` in a URL, and the signing values
// of any presigned URL that made it into a message.
import { version } from '../../../../package.json';
import { composeLog, redactReport, type LogParts } from '../../reportProblem';
import { fmtSize } from '../../state/clock.svelte';
import { dataset } from '../../state/dataset.svelte';
import { fmtClock, log } from '../../state/log.svelte';
import { runtime, toErrorInfo } from '../../state/runtime.svelte';
import { s3conn } from '../../state/s3conn.svelte';
import { steps } from '../../state/steps.svelte';
import { viewerMode } from '../../viewer/mode';
import { redactSigned, signedSecrets } from '../../viewer/signed';

/** a report must not wait on a Python that doesn't answer */
const STATUS_WAIT_MS = 3000;

async function storage(): Promise<string> {
  if (steps.busy) return 'unknown · step running';
  if (runtime.status !== 'ready') return `unknown · Python ${runtime.status === 'failed' ? 'failed to start' : 'starting'}`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('no answer')), STATUS_WAIT_MS)));
    const s = await Promise.race([runtime.backend.call('snapshot.status', {}), late]);
    if (!s.available) return `unavailable${s.reason ? ` · ${s.reason}` : ''}`;
    const room = s.quota_bytes != null && s.usage_bytes != null ? ` · ${fmtSize(s.usage_bytes)} of ${fmtSize(s.quota_bytes)} used` : '';
    return `available${room}`;
  } catch (e) {
    return `unknown · ${toErrorInfo(e).message.split('\n')[0]}`;
  } finally {
    clearTimeout(timer);
  }
}

/** What to redact from anything that leaves the app as text. */
export const reportSecrets = (): string[] => [...s3conn.secretValues, ...runtime.secrets(), ...(viewerMode.signed ? signedSecrets(viewerMode.src) : [])];

/** The report's lines, each redacted (before any size cut, so no secret is left in part). */
export async function logParts(): Promise<LogParts> {
  const env = runtime.env;
  const sum = dataset.summary;
  const head = [
    `sclab-web ${version}`,
    `sclab ${env?.sclab ?? 'unknown'} · Python ${env?.python ?? 'unknown'} · Pyodide ${env?.pyodide ?? 'none'}`,
    `Backend · ${runtime.backend.label}`,
    `Browser · ${typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown'}`,
    `Cross-origin isolated · ${typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated ? 'yes' : 'no'}`,
    `Restore points · ${await storage()}`,
  ];
  const datasetLine = `Dataset · ${sum ? `${sum.name} · ${sum.n_obs.toLocaleString('en-US')} × ${sum.n_vars.toLocaleString('en-US')}` : 'none'}`;
  const errors = log.errors.map((e) => `[${fmtClock(e.at)}] ${e.where} · ${e.type}: ${e.message}${e.traceback ? `\n${e.traceback.trimEnd()}` : ''}`);
  const events = log.events.map((e) => `[${fmtClock(e.at)}] ${e.src === 'toast' ? `(${e.level}) ` : ''}${e.text}`);
  const output = log.output.map((o) => `[${fmtClock(o.at)}] ${o.stream === 'stderr' ? '(stderr) ' : ''}${o.call ? `${o.call} · ` : ''}${o.text}`);
  const secrets = reportSecrets();
  // a signed address (any, not only the viewer's): its query cut (SPEC §3.12)
  const clean = (s: string) => redactReport(redactSigned(s), secrets);
  return { head: head.map(clean), dataset: clean(datasetLine), errors: errors.map(clean), events: events.map(clean), output: output.map(clean) };
}

export async function bugReport(): Promise<string> {
  return composeLog(await logParts());
}
