<!-- Jupyter kernel connection (KernelConnect.dc.html): the one kernel form, in Settings → Backend and in the picker's
     Backend card. The local app (the page served by sclab-web's Jupyter server extension): a read-only card; served by a
     JupyterHub server, the card says so, links the Hub's control panel and shows the connection's state (signed out:
     Sign in; the server stopped: Start server). A kernel in
     use: its status (connected, reconnecting, disconnected, restarted) and its action (Disconnect, Retry, Reopen).
     Otherwise the form: Server address, Token (masked, show/hide), Remember on this device; Test and Connect, the run
     line, one result line with its action or a command to copy. The token is read from its input when Test or Connect
     runs and never kept in app state (only the connection holds it); "Remember on this device" stores it. State:
     state/kernel.svelte.ts. `?server=<address>` (state/urlArgs.svelte.ts) fills the address, puts the focus in the token
     field and shows its hint; a whole printed line pasted there gives the address and the token (serverSetup/paste). -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { HUB_SIGNED_OUT, HUB_STOPPED } from '../../backend/kernel/profile';
  import { gbText, kernelUi, readRemembered, versionsLine, type KcResult } from '../../state/kernel.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { kernels } from '../../state/kernels.svelte';
  import { serverSetup, SETUP_TEXT } from '../../state/serverSetup.svelte';
  import { KERNELS_TEXT } from '../../state/kernelsText';
  import { parseServerLine } from '../../serverSetup/paste';
  import { URL_ARGS_TEXT } from '../../urlArgs';
  import Icon from '../Icon.svelte';

  // ?server's address wins, then the dev hint's; a remembered token only goes with its own address
  const pre = kernelUi.prefill;
  const remembered = readRemembered();
  const kept = remembered && (pre ? remembered.url === pre.address : !kernelUi.hinted || remembered.url === kernelUi.startAddress) ? remembered : null;
  let address = $state(pre?.address ?? kept?.url ?? kernelUi.startAddress);
  let keep = $state(!!kept);
  let showToken = $state(false);
  let copied = $state(false);
  let tokenEl = $state<HTMLInputElement | null>(null);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;

  /** the ?server prefill this form has taken */
  let seen = pre?.n ?? 0;

  onMount(() => {
    // the remembered token goes straight into the field (never through app state)
    if (kept?.token && tokenEl) tokenEl.value = kept.token;
    if (pre) tokenEl?.focus();
    return () => clearTimeout(copyTimer);
  });

  // a ?server prefill while the form is already shown: its address, an empty token field with the focus
  $effect(() => {
    const p = kernelUi.prefill;
    if (!p || p.n === seen) return;
    seen = p.n;
    address = p.address;
    if (tokenEl) {
      tokenEl.value = '';
      tokenEl.focus();
    }
  });

  /** A token typed or pasted; the whole line the server printed: its address and token (the line itself is not kept). */
  function onToken() {
    kernelUi.edited();
    const v = tokenEl?.value ?? '';
    if (!tokenEl || !v.includes('://')) return;
    const r = parseServerLine(v);
    if (!r.ok) return;
    tokenEl.value = r.token;
    address = r.baseUrl;
  }

  const local = kernelUi.local;
  const hub = kernelUi.hub;
  const connected = $derived(runtime.backend.kind === 'kernel' && !local);
  const run = $derived(kernelUi.running);
  const res = $derived(kernelUi.result);
  const filled = $derived(!!address.trim());
  const busy = $derived(!!run || !!runtime.switching);
  const host = $derived(runtime.kernelHost);

  /** "sclab 0.5.0 · Python 3.12 · memory limit 64 GB" (cgroup) or "… · machine memory 32 GB, shared" */
  const verLine = $derived.by(() => {
    const env = runtime.env;
    if (!env) return '';
    const limit = runtime.memory?.limit ?? env.memory_limit ?? null;
    const source = runtime.memory?.source ?? env.memory_source ?? null;
    const mem = limit ? (source === 'host' ? `machine memory ${gbText(limit)}, shared` : `memory limit ${gbText(limit)}`) : '';
    return [versionsLine(env), mem].filter(Boolean).join(' · ');
  });

  const status = $derived.by(() => {
    const c = runtime.conn;
    switch (c.state) {
      case 'reconnecting':
        return { tone: 'run', title: `Reconnecting${c.attempt ? ` · ${c.attempt} of ${c.of}` : ''}`, line: `${host} · kernel data kept`, act: '' };
      case 'disconnected':
        return { tone: 'bad', title: `Disconnected · ${host}`, line: 'Kernel data kept', act: 'Retry' };
      case 'restarted':
        return { tone: 'bad', title: 'Kernel restarted · no data', line: verLine, act: 'Reopen' };
      case 'moved':
        return { tone: 'bad', title: KERNELS_TEXT.moved, line: host, act: KERNELS_TEXT.takeBack };
      case 'gone':
        return { tone: 'bad', title: kernels.banner?.title ?? KERNELS_TEXT.shutDone, line: host, act: KERNELS_TEXT.startNew };
      default:
        return { tone: 'ok', title: `Connected · ${host}`, line: verLine, act: 'Disconnect' };
    }
  });

  /** The JupyterHub card: its title while connected, else the connection's state (a lapse: its own title and action) */
  const hubStatus = $derived.by(() => {
    const c = runtime.conn;
    if (c.state === 'disconnected' && c.cause === 'signedOut') return { tone: 'bad', title: HUB_SIGNED_OUT, line: 'Kernel data kept', act: 'Sign in' };
    if (c.state === 'disconnected' && c.cause === 'stopped') return { tone: 'bad', title: HUB_STOPPED, line: runtime.datasetOpen() ? 'Kernel data lost · Reopen the dataset' : '', act: 'Start server' };
    if (c.state !== 'connected') return status;
    const title = `Jupyter kernel · your JupyterHub server${hub?.serverName ? ` · ${hub.serverName}` : ''}`;
    return { tone: 'neutral', title, line: verLine, act: '' };
  });

  function hubAct() {
    const c = runtime.conn;
    if (c.state === 'disconnected' && c.cause === 'signedOut') kernelUi.signIn();
    else if (c.state === 'disconnected' && c.cause === 'stopped') kernelUi.startServer();
    else statusAct();
  }

  function statusAct() {
    const c = runtime.conn.state;
    if (c === 'disconnected') void kernelUi.retry();
    else if (c === 'restarted') kernelUi.reopen();
    else if (c === 'moved') kernels.takeBack();
    else if (c === 'gone') void kernels.startNew();
    else void kernelUi.disconnect();
  }

  const token = () => tokenEl?.value ?? '';
  /** what Retry repeats: the last Test or Connect */
  let last: 'test' | 'connect' = 'connect';

  function test() {
    if (!filled || busy) return;
    last = 'test';
    void kernelUi.test(address, token());
  }

  async function connect() {
    if (!filled || busy) return;
    last = 'connect';
    const r = await kernelUi.connect(address, token(), keep);
    if (r?.ok && tokenEl) tokenEl.value = '';
    if (r?.ok) kernelUi.prefill = null; // ?server is done: no hint or focus when the form shows again
  }

  /** Retry runs the last Test or Connect again; Start new kernel connects (the refused kernel was forgotten: a new one
   *  starts). */
  function resAct(act: KcResult['act']) {
    if (act === 'retry' && last === 'test') test();
    else void connect();
  }

  function copy(text: string) {
    try {
      void navigator.clipboard?.writeText(text);
    } catch {
      /* clipboard refused */
    }
    copied = true;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => (copied = false), 1500);
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      void connect();
    }
  }
</script>

<div class="kc">
  {#if local && hub}
    <div role="status" class="block {hubStatus.tone}" data-kc-hub={runtime.conn.cause ?? runtime.conn.state}>
      {#if hubStatus.tone === 'neutral'}
        <Icon name="check" size={16} style="color:var(--sc-ok);margin-top:2px;flex:0 0 auto" />
      {:else if hubStatus.tone === 'run'}
        <Icon name="loader-circle" size={16} spin style="color:var(--sc-run);margin-top:2px;flex:0 0 auto" />
      {:else}
        <Icon name="circle-x" size={16} style="color:var(--sc-danger);margin-top:2px;flex:0 0 auto" />
      {/if}
      <div class="lines">
        <strong>{hubStatus.title}</strong>
        {#if hubStatus.line}<span class="ver">{hubStatus.line}</span>{/if}
        <a class="hublink" href={hub.controlPanel} target="_blank" rel="noopener">Hub control panel</a>
      </div>
      {#if hubStatus.act}
        <button type="button" class="btn" data-sc="btn-secondary" onclick={hubAct}>{hubStatus.act}</button>
      {/if}
    </div>
  {:else if local}
    <div role="status" class="block neutral">
      <Icon name="check" size={16} style="color:var(--sc-ok);margin-top:2px;flex:0 0 auto" />
      <div class="lines">
        <strong>Jupyter kernel · served by this Jupyter server</strong>
        {#if verLine}<span class="ver">{verLine}</span>{/if}
      </div>
    </div>
  {:else if connected}
    <div role="status" class="block {status.tone}" data-kc-status={runtime.conn.state}>
      {#if status.tone === 'ok'}
        <Icon name="check" size={16} style="color:var(--sc-ok);margin-top:2px;flex:0 0 auto" />
      {:else if status.tone === 'run'}
        <Icon name="loader-circle" size={16} spin style="color:var(--sc-run);margin-top:2px;flex:0 0 auto" />
      {:else}
        <Icon name="circle-x" size={16} style="color:var(--sc-danger);margin-top:2px;flex:0 0 auto" />
      {/if}
      <div class="lines">
        <strong>{status.title}</strong>
        {#if status.line}<span class="ver">{status.line}</span>{/if}
      </div>
      {#if status.act}
        <button type="button" class="btn" data-sc="btn-secondary" disabled={!!runtime.switching} onclick={statusAct}>{status.act}</button>
      {/if}
    </div>
  {:else}
    <div class="fields">
      <label class="addr"
        >Server address
        <input
          name="kernel-address"
          class="field mono"
          data-sc="field"
          type="url"
          bind:value={address}
          oninput={() => kernelUi.edited()}
          onkeydown={onKey}
          placeholder="http://localhost:8888/"
          spellcheck="false"
          autocomplete="off"
        />
      </label>
      <label class="tok"
        >Token
        <span class="tokwrap">
          <!-- svelte-ignore a11y_autofocus -->
          <input
            name="kernel-token"
            bind:this={tokenEl}
            class="field mono"
            data-sc="field"
            type={showToken ? 'text' : 'password'}
            autofocus={!!kernelUi.prefill}
            aria-describedby={kernelUi.prefill ? 'kc-token-hint' : undefined}
            oninput={onToken}
            onkeydown={onKey}
            spellcheck="false"
            autocomplete="new-password"
            data-1p-ignore
            data-lpignore="true"
            data-bwignore
          />
          <button
            type="button"
            class="icon-btn eye"
            data-sc="btn-icon"
            aria-label={showToken ? 'Hide token' : 'Show token'}
            aria-pressed={showToken}
            title={showToken ? 'Hide token' : 'Show token'}
            onclick={() => (showToken = !showToken)}
          >
            <Icon name={showToken ? 'eye-off' : 'eye'} size={16} />
          </button>
        </span>
        {#if kernelUi.prefill}<span class="hint tokhint" id="kc-token-hint" data-kc-token-hint>{URL_ARGS_TEXT.tokenHint}</span>{/if}
      </label>
    </div>

    <button type="button" class="btn setup" data-sc="btn-ghost" data-server-setup-open onclick={() => serverSetup.show()}>{SETUP_TEXT.open}</button>

    <div class="remember">
      <label class="cb"><input name="kernel-remember" type="checkbox" bind:checked={keep} />Remember on this device</label>
      {#if keep}
        <div role="note" class="warnline">
          <Icon name="triangle-alert" size={16} style="color:var(--sc-warn);margin-top:1px;flex:0 0 auto" />
          <span>Stored in this browser · anyone using this profile can read it</span>
        </div>
      {/if}
    </div>

    <div class="acts">
      <button type="button" class="btn" data-sc={filled && !busy ? 'btn-secondary' : undefined} disabled={!filled || busy} onclick={test}>Test</button>
      <button type="button" class="btn" data-sc={filled && !busy ? 'btn-primary' : undefined} disabled={!filled || busy} onclick={() => void connect()}
        >{run?.what === 'connect' ? 'Connecting…' : 'Connect'}</button
      >
      {#if run}
        <span role="status" class="runline"
          ><Icon name="loader-circle" size={16} spin style="color:var(--sc-run)" />{run.what === 'connect' ? `Connecting to ${run.host}` : `Testing ${run.host}`}</span
        >
      {/if}
      {#if !keep}<span class="hint">Kept for this session only</span>{/if}
    </div>

    {#if res}
      <div role="status" class="block result {res.ok ? 'ok' : 'bad'}" data-kc-result={res.id}>
        <div class="resrow">
          <Icon name={res.ok ? 'circle-check' : 'circle-x'} size={16} style="margin-top:2px;flex:0 0 auto" />
          <span class="restext">{res.text}</span>
          {#if res.act}
            <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={busy} onclick={() => resAct(res.act)}>{res.actLabel}</button>
          {/if}
        </div>
        {#if res.code}
          {@const code = res.code}
          <div class="coderow">
            <code data-kc-code="1">{code}</code>
            <button type="button" class="btn btn-sm" data-sc="btn-secondary" aria-label="Copy command" onclick={() => copy(code)}>{copied ? 'Copied' : 'Copy'}</button>
          </div>
        {/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  .kc {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    min-width: 0;
    font-size: var(--sc-fs-md);
    color: var(--sc-ink);
  }
  .block {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    box-sizing: border-box;
    padding: var(--sc-s-2) var(--sc-s-3);
    border-radius: var(--sc-r-md);
    line-height: var(--sc-lh-body);
  }
  .block.ok {
    background: var(--sc-ok-soft);
    border: 1px solid var(--sc-ok-line);
    color: var(--sc-ok-ink);
  }
  .block.run {
    background: var(--sc-run-soft);
    border: 1px solid var(--sc-run-line);
    color: var(--sc-run-ink);
  }
  .block.bad {
    background: var(--sc-danger-soft);
    border: 1px solid var(--sc-danger-line);
    color: var(--sc-danger-ink);
  }
  .block.neutral {
    background: var(--sc-surface-2);
    border: 1px solid var(--sc-line-soft);
    color: var(--sc-ink);
  }
  .lines {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .lines strong {
    font-weight: var(--sc-fw-semibold);
  }
  .hublink {
    align-self: flex-start;
    font-size: var(--sc-fs-sm);
  }
  .ver {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: inherit;
    opacity: 0.88;
    font-variant-numeric: tabular-nums;
  }
  .fields {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-3);
    align-items: flex-start;
  }
  .fields label {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .addr {
    flex: 2 1 260px;
  }
  .tok {
    flex: 1 1 200px;
  }
  .tokwrap {
    position: relative;
    display: block;
  }
  .tokwrap .field {
    padding-right: var(--sc-h-md);
  }
  .tokhint {
    font-weight: var(--sc-fw-regular);
  }
  .eye {
    position: absolute;
    right: 0;
    top: 0;
    color: var(--sc-ink-2);
  }
  .setup {
    align-self: flex-start;
    margin-top: calc(-1 * var(--sc-s-2));
  }
  .remember {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .cb {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-md);
    align-self: flex-start;
    cursor: pointer;
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
  }
  .cb input {
    margin: 0;
    width: 16px;
    height: 16px;
    accent-color: var(--sc-ink);
  }
  .warnline {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: var(--sc-muted);
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2) var(--sc-s-3);
  }
  .runline {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-2);
    color: var(--sc-run-ink);
  }
  .hint {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: var(--sc-muted);
  }
  .result {
    flex-direction: column;
    align-items: stretch;
  }
  .resrow {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
  }
  .restext {
    flex: 1 1 auto;
    min-width: 0;
  }
  .coderow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  code {
    flex: 1 1 auto;
    min-width: 0;
    box-sizing: border-box;
    padding: var(--sc-s-1) var(--sc-s-2);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface);
    color: var(--sc-ink);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    line-height: 20px;
    overflow-wrap: anywhere;
    user-select: all;
  }
</style>
