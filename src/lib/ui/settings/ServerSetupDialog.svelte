<!-- "Set up a local server" (docs/contracts/server-setup.md), opened from the Kernel connect form: options on the left
     (System, Features, Plugins, Data folder, Port; remembered in browser storage), the Install and Start commands on the
     right (live, changed lines tinted, Copy), Connect across the bottom (the address the server prints; the existing
     connection check, its run line and result here; success closes the dialog). The pasted line stays in its field:
     the token goes only to the connection. Nothing runs or downloads from the page. Columns stack below 720 px. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { kernelUi } from '../../state/kernel.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { extraNote, listedExtras, pasteInfo, serverSetup as S, SETUP_TEXT as T, type PasteInfo } from '../../state/serverSetup.svelte';
  import Icon from '../Icon.svelte';

  const errors = $derived(S.errors);
  const cmds = $derived(S.commands);
  const blocked = $derived(!cmds);

  /** the last commands the options gave: shown grayed while an option has an error */
  let last = $state<{ install: string; start: string }>({ install: '', start: '' });
  const view = $derived(cmds ?? last);
  /** per block and line: a stamp that changes when the line does (re-runs its tint); 0 = no tint */
  let stamps = $state<Record<'install' | 'start', number[]>>({ install: [], start: [] });
  let stamp = 0;
  $effect(() => {
    const c = cmds;
    if (!S.open || !c) return;
    untrack(() => {
      if (c.install === last.install && c.start === last.start) return;
      const first = !last.install;
      for (const k of ['install', 'start'] as const) {
        const before = last[k].split('\n');
        stamps[k] = c[k].split('\n').map((text, i) => (first ? 0 : before[i] === text ? (stamps[k][i] ?? 0) : ++stamp));
      }
      last = c;
    });
  });
  const linesOf = (k: 'install' | 'start') => (view[k] ? view[k].split('\n') : []);

  let copied = $state<'install' | 'start' | null>(null);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  function copy(k: 'install' | 'start') {
    try {
      void navigator.clipboard?.writeText(view[k]);
    } catch {
      /* clipboard refused */
    }
    copied = k;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => (copied = null), 2000);
  }

  // ---- Connect: the field holds the line (and its token); only its facts are kept here
  let lineEl = $state<HTMLInputElement | null>(null);
  let info = $state<PasteInfo>(null);
  const run = $derived(kernelUi.running);
  const res = $derived(S.tried ? kernelUi.result : null);
  const busy = $derived(!!run || !!runtime.switching);
  const canConnect = $derived(!!info && 'host' in info && !busy);

  function onLine() {
    info = pasteInfo(lineEl?.value ?? '');
    if (!run) kernelUi.edited();
  }

  async function connect() {
    if (!canConnect || !lineEl) return;
    const ok = await S.connect(lineEl.value);
    if (ok && lineEl) {
      lineEl.value = '';
      info = null;
    }
  }

  function onLineKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      void connect();
    }
  }

  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && S.open && !run) {
      e.preventDefault();
      e.stopPropagation();
      S.close();
    }
  }

  $effect(() => {
    if (!S.open) {
      info = null;
      clearTimeout(copyTimer);
      copied = null;
      last = { install: '', start: '' };
      stamps = { install: [], start: [] };
    }
  });

  const SYSTEMS = [
    ['unix', T.unix],
    ['windows', T.windows],
  ] as const;
  const BLOCKS = [
    ['install', T.install, T.installNote],
    ['start', T.start, T.startNote],
  ] as const;
</script>

<svelte:window onkeydowncapture={winKey} />

{#if S.open}
  <!-- while Connect runs, a switch's confirm (a dataset open) goes above this dialog -->
  <div class="scrim" class:behind={!!run}>
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-setup-title" aria-describedby="sc-setup-sub" tabindex="-1" data-server-setup>
      <div class="head">
        <div class="titles">
          <h2 id="sc-setup-title">{T.title}</h2>
          <p id="sc-setup-sub" class="muted">{T.subtitle}</p>
        </div>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" disabled={!!run} onclick={() => S.close()}>
          <Icon name="x" size={16} />
        </button>
      </div>

      <div class="cols">
        <div class="opts">
          <div class="grp">
            <span class="lbl" id="sc-setup-os">{T.system}</span>
            <div role="radiogroup" aria-labelledby="sc-setup-os" class="seg">
              {#each SYSTEMS as [id, label] (id)}
                <button type="button" data-sc="seg" role="radio" aria-checked={S.os === id} class:on={S.os === id} onclick={() => S.setOs(id)}>{label}</button>
              {/each}
            </div>
          </div>

          <fieldset class="grp">
            <legend class="lbl">{T.features}</legend>
            {#each listedExtras() as x (x.name)}
              <label class="cb" data-extra={x.name}>
                <input type="checkbox" name="setup-extra-{x.name}" checked={S.extras.includes(x.name)} onchange={(e) => S.setExtra(x.name, e.currentTarget.checked)} />
                <span class="cbtext"><span class="name">{x.name}</span><span class="note">{extraNote(x)}</span></span>
              </label>
            {/each}
            <label class="cb" data-extra="jupyterlab">
              <input type="checkbox" name="setup-lab" checked={S.lab} onchange={(e) => S.setLab(e.currentTarget.checked)} />
              <span class="cbtext"><span class="name">{T.lab}</span><span class="note">{T.labNote}</span></span>
            </label>
            <p class="note">{T.noR}</p>
          </fieldset>

          <label class="fld"
            >{T.plugins}
            <input
              name="setup-plugins"
              class="field mono"
              data-sc="field"
              value={S.pluginsText}
              oninput={(e) => S.setPlugins(e.currentTarget.value)}
              placeholder={T.pluginsPlaceholder}
              spellcheck="false"
              autocomplete="off"
              aria-invalid={!!errors.plugins}
            />
            {#if errors.plugins}<span class="err" data-err="plugins">{errors.plugins}</span>{:else}<span class="note">{T.pluginsHint}</span>{/if}
          </label>

          <label class="fld"
            >{T.dataDir}
            <input
              name="setup-data-dir"
              class="field mono"
              data-sc="field"
              value={S.dataDir}
              oninput={(e) => S.setDataDir(e.currentTarget.value)}
              spellcheck="false"
              autocomplete="off"
              aria-invalid={!!errors.dataDir}
            />
            {#if errors.dataDir}<span class="err" data-err="dataDir">{errors.dataDir}</span>{:else}<span class="note">{T.dataDirHint}</span>{/if}
          </label>

          <label class="fld port"
            >{T.port}
            <input
              name="setup-port"
              class="field mono"
              data-sc="field"
              type="number"
              min="1024"
              max="65535"
              value={S.portText}
              oninput={(e) => S.setPort(e.currentTarget.value)}
              aria-invalid={!!errors.port}
            />
            {#if errors.port}<span class="err" data-err="port">{errors.port}</span>{/if}
          </label>
        </div>

        <div class="cmds">
          {#if blocked}<p class="note" role="status">{T.fix}</p>{/if}
          {#each BLOCKS as [k, head, note] (k)}
            <div class="block" class:off={blocked} data-block={k}>
              <div class="bh">
                <h3>{head}</h3>
                <span class="note">{note}</span>
              </div>
              <div class="code">
                <pre aria-label="{head} command">{#each linesOf(k) as text, i (`${i}:${stamps[k][i] ?? 0}`)}<span class="ln" class:tint={(stamps[k][i] ?? 0) > 0}>{text}</span>{'\n'}{/each}</pre>
                {#if !blocked}
                  <button type="button" class="btn btn-sm copy" data-sc="btn-secondary" aria-label="Copy {head.toLowerCase()} command" onclick={() => copy(k)}>{copied === k ? T.copied : T.copy}</button>
                {/if}
              </div>
            </div>
          {/each}
        </div>
      </div>

      <div class="connect">
        <div class="bh">
          <h3>{T.connect}</h3>
          <span class="note">{T.connectNote}</span>
        </div>
        <div class="row">
          <input
            name="setup-server-line"
            bind:this={lineEl}
            class="field mono"
            data-sc="field"
            oninput={onLine}
            onkeydown={onLineKey}
            placeholder={T.pastePlaceholder}
            aria-label={T.connectNote}
            spellcheck="false"
            autocomplete="off"
            data-1p-ignore
            data-lpignore="true"
            data-bwignore
          />
          <button type="button" class="btn" data-sc={canConnect ? 'btn-primary' : undefined} disabled={!canConnect} onclick={() => void connect()}
            >{run?.what === 'connect' ? 'Connecting…' : T.connect}</button
          >
        </div>
        {#if info && 'host' in info}
          <span class="note found" data-paste="ok"><Icon name="check" size={14} style="color:var(--sc-ok)" />{T.tokenFound(info.host)}</span>
        {:else if info}
          <span class="err" data-paste="error">{info.error}</span>
        {/if}
        {#if run}
          <span role="status" class="runline"><Icon name="loader-circle" size={16} spin style="color:var(--sc-run)" />{`Connecting to ${run.host}`}</span>
        {/if}
        {#if res}
          <div role="status" class="result {res.ok ? 'ok' : 'bad'}" data-kc-result={res.id}>
            <Icon name={res.ok ? 'circle-check' : 'circle-x'} size={16} style="margin-top:2px;flex:0 0 auto" />
            <span class="restext">{res.text}</span>
            {#if res.act}
              <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={busy} onclick={() => void connect()}>{res.actLabel}</button>
            {/if}
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: 24px 0;
    box-sizing: border-box;
    overflow-y: auto;
    scrollbar-gutter: stable;
    background: var(--sc-scrim);
    cursor: default;
    text-align: left;
    white-space: normal;
  }
  .scrim.behind {
    z-index: 55;
  }
  /* at most the viewport less 24 px above and below: the header and the Connect row stay, the options and the commands
     scroll between them */
  .dlg {
    width: 860px;
    max-width: calc(100% - 32px);
    max-height: calc(100vh - 48px);
    max-height: calc(100dvh - 48px);
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    outline: none;
    color: var(--sc-ink);
    font-size: var(--sc-fs-md);
  }
  .head {
    flex: 0 0 auto;
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .titles {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  h2 {
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  h3 {
    margin: 0;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
  }
  .muted,
  .note {
    margin: 0;
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: var(--sc-muted);
  }
  .err {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: var(--sc-danger-ink);
  }
  .cols {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    scrollbar-gutter: stable;
    display: grid;
    grid-template-columns: 300px minmax(0, 1fr);
    gap: var(--sc-s-4);
    padding: var(--sc-s-4);
  }
  @media (max-width: 720px) {
    .cols {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .opts {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    min-width: 0;
  }
  .grp {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    margin: 0;
    padding: 0;
    border: 0;
    min-width: 0;
  }
  .lbl,
  .fld {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  legend.lbl {
    padding: 0;
    margin-bottom: var(--sc-s-1);
  }
  .fld {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .fld.port .field {
    width: 120px;
  }
  .seg {
    display: inline-flex;
    align-self: flex-start;
    align-items: stretch;
    box-sizing: border-box;
    height: var(--sc-h-md);
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    box-sizing: border-box;
    height: 100%;
    padding: 0 var(--sc-s-3);
    border: 0;
    border-left: 1px solid var(--sc-line-strong);
    cursor: pointer;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    line-height: 1;
    white-space: nowrap;
    background: var(--sc-surface);
    color: var(--sc-ink);
  }
  .seg button:first-child {
    border-left: 0;
  }
  .seg button.on {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
  }
  .cb {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    cursor: pointer;
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
  }
  .cb input {
    margin: 2px 0 0;
    width: 16px;
    height: 16px;
    flex: 0 0 auto;
    accent-color: var(--sc-ink);
  }
  .cbtext {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .cbtext .note {
    font-weight: var(--sc-fw-regular, 400);
  }
  .cmds {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    min-width: 0;
  }
  .block {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .block.off {
    opacity: 0.45;
  }
  .bh {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--sc-s-1) var(--sc-s-2);
  }
  .code {
    position: relative;
    min-width: 0;
  }
  pre {
    margin: 0;
    min-height: 40px;
    box-sizing: border-box;
    padding: var(--sc-s-2) 72px var(--sc-s-2) var(--sc-s-3);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface-2);
    color: var(--sc-ink);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    line-height: 20px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .ln.tint {
    animation: sc-setup-tint 600ms ease-out;
  }
  @keyframes sc-setup-tint {
    from {
      background: var(--sc-accent-soft);
    }
    to {
      background: transparent;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .ln.tint {
      animation: none;
    }
  }
  .copy {
    position: absolute;
    top: var(--sc-s-1);
    right: var(--sc-s-1);
  }
  .connect {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4) var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
  }
  .row {
    display: flex;
    gap: var(--sc-s-2);
    align-items: center;
  }
  .row .field {
    flex: 1 1 auto;
    min-width: 0;
  }
  .found {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .runline {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-2);
    color: var(--sc-run-ink);
  }
  .result {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    border-radius: var(--sc-r-md);
    line-height: var(--sc-lh-body);
  }
  .result.ok {
    background: var(--sc-ok-soft);
    border: 1px solid var(--sc-ok-line);
    color: var(--sc-ok-ink);
  }
  .result.bad {
    background: var(--sc-danger-soft);
    border: 1px solid var(--sc-danger-line);
    color: var(--sc-danger-ink);
  }
  .restext {
    flex: 1 1 auto;
    min-width: 0;
  }
</style>
