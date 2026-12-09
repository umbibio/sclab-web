// sclab-web: does anything answer at a URL (src/lib/backend/kernel/diagnose.ts)? Served with
// Cross-Origin-Embedder-Policy: credentialless, so an opaque (no-cors) answer without Cross-Origin-Resource-Policy is
// not blocked here as it is in the cross-origin isolated page. Posts true (an answer), false (none), nothing else.
onmessage = async (e) => {
  try {
    await fetch(String(e.data), { mode: 'no-cors', credentials: 'omit', cache: 'no-store' });
    postMessage(true);
  } catch {
    postMessage(false);
  }
};
