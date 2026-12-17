// Who may show this page in a frame (docs/contracts/viewer.md "Frame guards"). The deploy's _headers file sets CSP
// frame-ancestors on hosts that read it (the browser then refuses the frame itself); this is the guard for hosts that
// don't: src/main.ts checks it before anything renders or Python starts, and shows "Open in its own tab" instead.
//   - the full app: never in a frame (any parent, same origin included);
//   - the viewer: not framed, or framed by its own origin or a site of embed_allow. The parent's origin comes from
//     location.ancestorOrigins where the browser has it (Chromium, Safari: every ancestor, not forgeable), else from
//     document.referrer (Firefox: the direct parent only; a parent that sends no referrer is refused).
import type { ParsedConfig, ViewerConfig } from './config';
import { VIEWER_TEXT } from './text';

export interface FrameEnv {
  /** the page is not the top window */
  framed: boolean;
  /** location.ancestorOrigins, nearest first; null where the browser has none */
  ancestors: string[] | null;
  /** document.referrer ('' when none) */
  referrer: string;
  /** this page's origin */
  self: string;
}

type Win = Pick<Window, 'self' | 'top'> & { location: Pick<Location, 'origin'> & { ancestorOrigins?: DOMStringList }; document: Pick<Document, 'referrer'> };

export function frameEnv(w: Win = window): FrameEnv {
  let framed: boolean;
  try {
    framed = w.self !== w.top;
  } catch {
    framed = true; // a cross-origin top that can't even be compared
  }
  const ao = w.location.ancestorOrigins;
  return { framed, ancestors: ao ? Array.from({ length: ao.length }, (_, i) => ao.item(i) ?? '') : null, referrer: w.document.referrer || '', self: w.location.origin };
}

/** The full app renders only as the top window. */
export function fullAppAllowed(env: FrameEnv): boolean {
  return !env.framed;
}

/** The viewer renders unframed, or framed only by its own origin and the sites of `allow` (origins). */
export function viewerAllowed(env: FrameEnv, allow: readonly string[]): boolean {
  if (!env.framed) return true;
  const ok = new Set([env.self, ...allow]);
  if (env.ancestors) return env.ancestors.length > 0 && env.ancestors.every((o) => ok.has(o));
  try {
    return ok.has(new URL(env.referrer).origin);
  } catch {
    return false;
  }
}

/** What src/main.ts mounts: the full app, the viewer, or a notice (a frame it may not run in, a bad viewer.json). */
export type Start = { kind: 'app' } | { kind: 'viewer'; config: ViewerConfig } | { kind: 'notice'; text: string; href?: string };

/** `parsed`: the deploy's viewer.json (null: none); `href`: this page's address (the notice's "Open in its own tab"). */
export function decideStart(parsed: ParsedConfig | null, env: FrameEnv, href: string): Start {
  if (!parsed) return fullAppAllowed(env) ? { kind: 'app' } : { kind: 'notice', text: VIEWER_TEXT.framedApp, href };
  if (!parsed.ok) return { kind: 'notice', text: VIEWER_TEXT.badConfig(parsed.error) };
  if (!viewerAllowed(env, parsed.config.embed_allow)) return { kind: 'notice', text: VIEWER_TEXT.framedViewer, href };
  return { kind: 'viewer', config: parsed.config };
}
