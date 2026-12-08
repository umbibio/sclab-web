// "Copy for bug report": environment, then the whole session log (errors, events, output). Redacted: S3 secrets and
// session tokens the app holds, the kernel token, and the signing values of any presigned URL that made it into a message.
import { version } from '../../../../package.json';
import { fmtSize } from '../../state/clock.svelte';
import { dataset } from '../../state/dataset.svelte';
import { fmtClock, log } from '../../state/log.svelte';
import { runtime, toErrorInfo } from '../../state/runtime.svelte';
import { s3conn } from '../../state/s3conn.svelte';
import { redact } from '../../storage/s3auth';
import { steps } from '../../state/steps.svelte';

async function storage(): Promise<string> {
  if (steps.busy) return 'unknown · step running';
  try {
    const s = await runtime.backend.call('snapshot.status', {});
    if (!s.available) return `unavailable${s.reason ? ` · ${s.reason}` : ''}`;
    const room = s.quota_bytes != null && s.usage_bytes != null ? ` · ${fmtSize(s.usage_bytes)} of ${fmtSize(s.quota_bytes)} used` : '';
    return `available${room}`;
  } catch (e) {
    return `unknown · ${toErrorInfo(e).message.split('\n')[0]}`;
  }
}

export async function bugReport(): Promise<string> {
  const env = runtime.env;
  const sum = dataset.summary;
  const head = [
    `sclab-web ${version}`,
    `sclab ${env?.sclab ?? 'unknown'} · Python ${env?.python ?? 'unknown'} · Pyodide ${env?.pyodide ?? 'none'}`,
    `Backend · ${runtime.backend.label}`,
    `Browser · ${typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown'}`,
    `Cross-origin isolated · ${typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated ? 'yes' : 'no'}`,
    `Restore points · ${await storage()}`,
    `Dataset · ${sum ? `${sum.name} · ${sum.n_obs.toLocaleString('en-US')} × ${sum.n_vars.toLocaleString('en-US')}` : 'none'}`,
  ];
  const errors = log.errors.map((e) => `[${fmtClock(e.at)}] ${e.where} · ${e.type}: ${e.message}${e.traceback ? `\n${e.traceback.trimEnd()}` : ''}`);
  const events = log.events.map((e) => `[${fmtClock(e.at)}] ${e.src === 'toast' ? `(${e.level}) ` : ''}${e.text}`);
  const output = log.output.map((o) => `[${fmtClock(o.at)}] ${o.stream === 'stderr' ? '(stderr) ' : ''}${o.call ? `${o.call} · ` : ''}${o.text}`);
  return redact(
    [
      head.join('\n'),
      `## Errors (${errors.length})\n${errors.join('\n\n') || 'none'}`,
      `## Events (${events.length})\n${events.join('\n') || 'none'}`,
      `## Output (${output.length})\n${output.join('\n') || 'none'}`,
    ].join('\n\n') + '\n',
    [...s3conn.secretValues, ...(runtime.backend.secrets?.() ?? [])],
  );
}
