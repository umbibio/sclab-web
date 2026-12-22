# Report a problem

The app builds the report; the deploy says where it goes. The app sends nothing over the network itself: it opens the
deploy's report page and hands it the report. That page checks for a human, submits and rate limits. It is not part of
this repository.

Code: `src/lib/reportProblem.ts` (payload, limits, hand-off), `src/lib/state/reportProblem.svelte.ts`,
`src/lib/ui/common/ReportDialog.svelte`, `src/lib/ui/history/bugReport.ts` (the text, shared with the Log tab's
"Copy for bug report"). Tests: `npm run test:report-problem`.

## Setting

`VITE_SCLAB_REPORT_URL` (build time): the absolute `https` URL of the report page, without credentials. Empty by
default; any other value counts as empty. Empty: the dialog has **Copy report** only. The kernel build
(`build:kernel`) always leaves it empty.

## Entry points

The step catalog (Ctrl K / ⌘K, under Help), Settings › About, the start page's header. All open one dialog.

## Dialog

- **What happened**: required for Send, at least 10 characters, at most 5,000.
- **Include session log**: on by default. Off: the environment lines only, without the dataset's name.
- **Preview** (collapsed): the log as it is copied and sent, editable. Edits are kept while the dialog is open.
- **Copy report**: title, description and log, separated by blank lines.
- **Send report**: only with a report address. One per opening, and one a minute per tab (`sessionStorage`
  `sclab.reportSentAt`). This only discourages repeats: the report page's server does the limiting.

## Message

```ts
{
  type: 'sclab-report',
  v: 1,
  report: {
    title: string,        // the description's first line, at most 100 characters
    description: string,
    log: string,          // as shown in Preview
    app: {
      version: string,    // sclab-web's version
      build: 'plain' | 'live' | 'pinned',
      backend: 'pyodide' | 'kernel' | 'mock',
      browser: string,    // "Firefox 131", or "unknown"
      os: string,         // Windows · macOS · Linux · ChromeOS · Android · iOS · unknown
    },
  },
}
```

**Size**: the message as UTF-8 JSON is at most 200,000 bytes. The log is trimmed from its start: the oldest output
lines go first, then events, then errors (`… N earlier cut`); the environment lines stay. Anything still too long is
cut from the start of the text (`… start cut (size limit)`). Preview says `Over 200 KB · oldest lines cut`.

**Redaction**: title, description and log never carry the app's S3 secret keys or session tokens, the Jupyter token,
the signing values of presigned URLs (`X-Amz-*`) or the value of a `token=` in a URL.

## Hand-off

The app opens the report page in a new window (`window.open(url, '_blank')`, without `noopener`). Which way the message
travels depends on whether the app's page is cross-origin isolated. A report page supports both.

### URL fragment (the app is cross-origin isolated)

The usual case: Cancel needs isolation (`Cross-Origin-Opener-Policy: same-origin`), and such a page loses its link to a
window of another origin, so no message can pass between them.

The app opens `<report URL>#sclab-report=<data>`, where `<data>` is the message above as UTF-8 JSON in base64url
without padding (up to about 270,000 characters). Any fragment in the configured URL is replaced. A fragment is not
sent to the server.

The report page reads it from `location.hash`, removes it at once (`history.replaceState`) and treats it as untrusted
input: anyone can make such a link.

### postMessage (the app is not isolated)

The app opens `<report URL>` as configured.

1. The report page posts to `window.opener`: `{ type: 'sclab-report-ready', v: 1 }`. The app's origin is not known to
   it, so this message carries nothing else (target origin `*`).
2. The app accepts it only if `event.origin` is the report URL's origin and `event.source` is the window it opened.
   Anything else is ignored.
3. The app posts the message above to that window, with that origin as target origin (never `*`).

The app waits 30 s for step 1, then says so; Copy report stays. Closing the dialog ends the wait. The report page must
not send a `Cross-Origin-Opener-Policy` that cuts its opener, and must not redirect to another origin.

A report page without a fragment or an opener (visited directly) shows its form empty.
