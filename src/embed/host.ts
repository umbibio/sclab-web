// embed.js, the host script (SPEC.md §2.5, §2.9): on a page that embeds the embed, it answers `hello` with `host`
// (the embed then shows Enlarge), enlarges a frame into a modal and back, and opens a modal for a Preview button
// (`data-sclab-embed="src=…"`). While a frame is enlarged the rest of the page is inert and doesn't scroll; Esc and a
// click on the scrim close it; the focus goes back to what opened it. Built as a classic script (IIFE), no imports
// at run time. The embed's origin is this script's own.
(() => {
  type W = Window & { __sclabEmbedHost?: boolean };
  const w = window as W;
  if (w.__sclabEmbedHost) return;
  w.__sclabEmbedHost = true;

  const script = document.currentScript as HTMLScriptElement | null;
  let origin = '';
  try {
    origin = new URL(script?.src ?? '').origin;
  } catch {
    return;
  }
  const base = `${origin}/`;

  type Open = { frame: HTMLIFrameElement; placeholder: HTMLElement | null; scrim: HTMLElement; back: HTMLElement | null; own: boolean; inert: { el: Element; was: boolean }[]; overflow: string; style: string };
  let open: Open | null = null;

  const isEmbedFrame = (f: HTMLIFrameElement) => {
    try {
      return new URL(f.src, location.href).origin === origin;
    } catch {
      return false;
    }
  };
  const frameOf = (src: MessageEventSource | null) => [...document.querySelectorAll('iframe')].find((f) => f.contentWindow === src && isEmbedFrame(f)) ?? null;
  const send = (f: HTMLIFrameElement, m: Record<string, unknown>) => f.contentWindow?.postMessage({ sclab: 1, ...m }, origin);

  function size(f: HTMLIFrameElement) {
    const vw = innerWidth;
    const vh = innerHeight;
    const s = f.style;
    s.position = 'fixed';
    s.zIndex = '2147483647';
    s.background = '#fff';
    s.border = '0';
    s.maxWidth = 'none';
    s.boxShadow = vw < 600 ? 'none' : '0 12px 40px rgba(27,30,35,.3)';
    if (vw < 600) {
      s.left = '0';
      s.top = '0';
      s.width = '100vw';
      s.height = '100vh';
      s.transform = 'none';
    } else {
      s.width = `${Math.min(1200, vw - 48)}px`;
      s.height = `${Math.min(800, vh - 48)}px`;
      s.left = '50%';
      s.top = '50%';
      s.transform = 'translate(-50%, -50%)';
    }
  }

  /** `inert` on everything outside the frame's ancestors (and the scrim). */
  function makeInert(f: Element, scrim: Element): { el: Element; was: boolean }[] {
    const out: { el: Element; was: boolean }[] = [];
    let n: Element = f;
    while (n.parentElement && n !== document.body) {
      for (const sib of n.parentElement.children) {
        if (sib === n || sib === scrim || sib.contains(scrim) || sib instanceof HTMLScriptElement) continue;
        out.push({ el: sib, was: (sib as HTMLElement).inert });
        (sib as HTMLElement).inert = true;
      }
      n = n.parentElement;
    }
    return out;
  }

  function enlarge(f: HTMLIFrameElement, back: HTMLElement | null, own: boolean) {
    if (open) return;
    const scrim = document.createElement('div');
    scrim.setAttribute('aria-hidden', 'true');
    Object.assign(scrim.style, { position: 'fixed', inset: '0', zIndex: '2147483646', background: 'rgba(27,30,35,.5)' });
    scrim.addEventListener('click', () => shrink());
    let placeholder: HTMLElement | null = null;
    const style = f.getAttribute('style') ?? '';
    if (!own) {
      // keep the frame's place in the page flow
      const r = f.getBoundingClientRect();
      placeholder = document.createElement('div');
      Object.assign(placeholder.style, { width: `${r.width}px`, height: `${r.height}px`, maxWidth: '100%' });
      f.parentNode?.insertBefore(placeholder, f);
    }
    // the frame stays where it is in the document (moving it would reload it); fixed over a scrim
    document.body.appendChild(scrim);
    if (own) document.body.appendChild(f);
    size(f);
    const overflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    open = { frame: f, placeholder, scrim, back, own, inert: makeInert(f, scrim), overflow, style };
    f.focus();
    // a Preview button's new frame isn't loaded yet (a post now would reach about:blank): its `hello` gets the state
    if (!own) send(f, { type: 'frame', state: 'modal', focus: true });
  }

  function shrink() {
    const o = open;
    if (!o) return;
    open = null;
    for (const { el, was } of o.inert) (el as HTMLElement).inert = was;
    document.documentElement.style.overflow = o.overflow;
    o.scrim.remove();
    if (o.own) o.frame.remove();
    else {
      o.frame.setAttribute('style', o.style);
      o.placeholder?.remove();
      send(o.frame, { type: 'frame', state: 'inline', focus: !o.back });
    }
    if (o.back) o.back.focus();
    else if (!o.own) o.frame.focus();
  }

  addEventListener('message', (ev) => {
    if (ev.origin !== origin) return;
    const d = ev.data as Record<string, unknown> | null;
    if (!d || typeof d !== 'object' || d.sclab !== 1 || typeof d.type !== 'string') return;
    const f = frameOf(ev.source);
    if (!f) return;
    if (d.type === 'hello') {
      send(f, { type: 'host', modal: true });
      if (open?.frame === f) send(f, { type: 'frame', state: 'modal', focus: true });
    }
    else if (d.type === 'enlarge') enlarge(f, null, false);
    else if (d.type === 'close' && open?.frame === f) shrink();
  });
  addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape' && open) shrink();
  });
  addEventListener('resize', () => open && size(open.frame));

  // Preview buttons: a frame with frame=modal, removed on close
  document.addEventListener('click', (e) => {
    const b = (e.target as Element | null)?.closest?.('[data-sclab-embed]') as HTMLElement | null;
    if (!b || open) return;
    e.preventDefault();
    const params = (b.getAttribute('data-sclab-embed') ?? '').replace(/^#/, '');
    const f = document.createElement('iframe');
    f.src = `${base}#${params}&frame=modal`;
    f.title = b.getAttribute('aria-label') || b.textContent?.trim() || 'sclab';
    f.setAttribute('allow', 'fullscreen');
    enlarge(f, b, true);
  });
})();
