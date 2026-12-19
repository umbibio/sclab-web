<!-- Connect to S3 (S3Connect.dc.html): Bucket; "S3-compatible endpoint" disclosure (AWS by default); Region; Access key
     ID; Secret access key (show/hide); "Temporary credentials" disclosure with the session token; Test connection and its
     result line; "Remember on this device" (off by default, always shown above the footer; checked: the local storage
     warning). Footer: Cancel, Connect (runs the test, connects when it can read); "Kept for this session only" under the
     buttons while Remember is off. Edit: the secret's placeholder "Leave empty to keep". Reconnect: "Reconnect to
     <bucket>", the hint by the checkbox. State: state/s3connect.svelte.ts. Mounted once (App.svelte), above any screen. -->
<script lang="ts">
  import { s3connect } from '../../state/s3connect.svelte';
  import Icon from '../Icon.svelte';

  const f = $derived(s3connect.form);
  const res = $derived(f?.result ?? null);

  let first = $state<HTMLInputElement | null>(null);
  let secretEl = $state<HTMLInputElement | null>(null);
  $effect(() => {
    if (!f) return;
    // reconnect: everything but the secret is there
    (f.mode === 'reconnect' ? secretEl : first)?.focus();
  });

  function winKey(e: KeyboardEvent) {
    if (!f) return;
    if (e.key === 'Escape') {
      // the dialog it was opened from (Browse S3, Export) stays open
      e.preventDefault();
      e.stopImmediatePropagation();
      s3connect.close();
    }
  }
  function fieldKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      void s3connect.connect();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

{#if f}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-s3c-title" tabindex="-1">
      <div class="head">
        <h2 id="sc-s3c-title">{f.title}</h2>
        <button type="button" class="icon-btn" data-sc="btn-icon" aria-label="Close" title="Close" onclick={() => s3connect.close()}>
          <Icon name="x" size={16} />
        </button>
      </div>

      <div class="body">
        <label class="lbl">
          Bucket
          <input
            name="s3-uri"
            class="field mono"
            data-sc="field"
            type="text"
            placeholder="s3://bucket/prefix"
            spellcheck="false"
            autocomplete="off"
            bind:this={first}
            bind:value={f.bucket}
            oninput={() => f.edited()}
            onkeydown={fieldKey}
          />
        </label>

        <div class="grp">
          <button type="button" class="btn disc" data-sc="btn-quiet" aria-expanded={f.epOpen} onclick={() => ((f.epOpen = !f.epOpen), f.edited())}>
            <Icon name={f.epOpen ? 'chevron-down' : 'chevron-right'} size={16} />
            S3-compatible endpoint
            {#if !f.epOpen}<span class="hint inl">AWS</span>{/if}
          </button>
          {#if f.epOpen}
            <label class="lbl">
              Endpoint
              <input
                name="s3-endpoint"
                class="field mono"
                data-sc="field"
                type="url"
                placeholder="https://s3.example.org"
                spellcheck="false"
                autocomplete="off"
                bind:value={f.endpoint}
                oninput={() => f.edited()}
                onkeydown={fieldKey}
              />
              <span class="hint">Empty uses AWS</span>
            </label>
          {/if}
        </div>

        <label class="lbl">
          Region
          <input name="s3-region" class="field mono" data-sc="field" type="text" placeholder="us-east-1" spellcheck="false" autocomplete="off" bind:value={f.region} oninput={() => f.edited()} onkeydown={fieldKey} />
          <span class="hint">Empty · automatic for AWS</span>
        </label>

        <label class="lbl">
          Access key ID
          <input name="s3-access-key-id" class="field mono" data-sc="field" type="text" spellcheck="false" autocomplete="off" data-1p-ignore data-lpignore="true" data-bwignore bind:value={f.keyId} oninput={() => f.edited()} onkeydown={fieldKey} />
        </label>

        <label class="lbl">
          Secret access key
          <span class="pw">
            <input
              name="s3-secret-key"
              class="field mono"
              data-sc="field"
              type={f.showSecret ? 'text' : 'password'}
              placeholder={f.mode === 'edit' ? 'Leave empty to keep' : ''}
              spellcheck="false"
              autocomplete="new-password"
              data-1p-ignore
              data-lpignore="true"
              data-bwignore
              bind:this={secretEl}
              bind:value={f.secret}
              oninput={() => f.edited()}
              onkeydown={fieldKey}
            />
            <button
              type="button"
              class="icon-btn eye"
              data-sc="btn-icon"
              aria-label={f.showSecret ? 'Hide secret' : 'Show secret'}
              aria-pressed={f.showSecret}
              title={f.showSecret ? 'Hide secret' : 'Show secret'}
              onclick={() => (f.showSecret = !f.showSecret)}
            >
              <Icon name={f.showSecret ? 'eye-off' : 'eye'} size={16} />
            </button>
          </span>
        </label>

        <div class="grp">
          <button type="button" class="btn disc" data-sc="btn-quiet" aria-expanded={f.tokOpen} onclick={() => (f.tokOpen = !f.tokOpen)}>
            <Icon name={f.tokOpen ? 'chevron-down' : 'chevron-right'} size={16} />
            Temporary credentials
          </button>
          {#if f.tokOpen}
            <label class="lbl">
              <span>Session token <span class="hint inl">· optional</span></span>
              <input name="s3-session-token" class="field mono" data-sc="field" type="password" spellcheck="false" autocomplete="new-password" data-1p-ignore data-lpignore="true" data-bwignore bind:value={f.token} oninput={() => f.edited()} onkeydown={fieldKey} />
            </label>
          {/if}
        </div>

        <div class="test">
          <button type="button" class="btn" data-sc={f.canTest ? 'btn-secondary' : undefined} disabled={!f.canTest} onclick={() => void f.run()}>Test connection</button>
          {#if f.test === 'running'}
            <span role="status" class="running"><Icon name="loader-circle" size={16} spin style="color:var(--sc-run)" />Testing…</span>
          {:else if res}
            <span role="status" class="res {res.kind}">
              <Icon name={res.kind === 'ok' ? 'circle-check' : res.kind === 'warn' ? 'triangle-alert' : 'circle-x'} size={16} style="margin-top:2px" />
              <span>{res.text}</span>
            </span>
          {/if}
        </div>

        <div class="grp">
          <label class="cb">
            <input name="s3-remember" type="checkbox" bind:checked={f.remember} />Remember on this device
            {#if f.mode === 'reconnect'}<span class="hint inl">Remember to skip this next time</span>{/if}
          </label>
          {#if f.remember}
            <div role="note" class="warnline">
              <Icon name="triangle-alert" size={16} style="color:var(--sc-warn);margin-top:1px" />
              <span>Stored in this browser · anyone using this profile can read it</span>
            </div>
          {/if}
        </div>
      </div>

      <div class="foot">
        <div class="btns">
          <button type="button" class="btn" data-sc="btn-secondary" onclick={() => s3connect.close()}>Cancel</button>
          <button type="button" class="btn" data-sc={f.canConnect ? 'btn-primary' : undefined} disabled={!f.canConnect} onclick={() => void s3connect.connect()}>
            {f.test === 'running' && f.connecting ? 'Connecting…' : 'Connect'}
          </button>
        </div>
        {#if !f.remember}<span class="hint">Kept for this session only</span>{/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 80;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-6) 0;
    box-sizing: border-box;
    background: var(--sc-scrim);
    cursor: default;
    text-align: left;
    white-space: normal;
  }
  .dlg {
    width: 480px;
    max-width: calc(100% - 32px);
    flex: 0 0 auto;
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
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  h2 {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
    overflow-wrap: anywhere;
  }
  .body {
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .lbl {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .lbl .field {
    width: 100%;
    box-sizing: border-box;
  }
  .hint {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    font-weight: var(--sc-fw-regular);
    color: var(--sc-muted);
  }
  .hint.inl {
    margin-left: var(--sc-s-1);
  }
  .grp {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .disc {
    align-self: flex-start;
    height: var(--sc-h-sm);
    margin-left: calc(-1 * var(--sc-s-1));
    padding: 0 var(--sc-s-1);
    color: var(--sc-ink-2);
  }
  .pw {
    position: relative;
    display: block;
  }
  .pw .field {
    padding-right: var(--sc-h-md);
  }
  .eye {
    position: absolute;
    right: 0;
    top: 0;
    width: var(--sc-h-md);
    height: var(--sc-h-md);
  }
  .test {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2) var(--sc-s-3);
  }
  .running {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-2);
    color: var(--sc-run-ink);
  }
  .res {
    display: inline-flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    min-width: 0;
    box-sizing: border-box;
    padding: var(--sc-s-1) var(--sc-s-2);
    border: 1px solid;
    border-radius: var(--sc-r-md);
    line-height: var(--sc-lh-body);
  }
  .res.ok {
    color: var(--sc-ok-ink);
    background: var(--sc-ok-soft);
    border-color: var(--sc-ok-line);
  }
  .res.warn {
    color: var(--sc-warn-ink);
    background: var(--sc-warn-soft);
    border-color: var(--sc-warn-line);
  }
  .res.danger {
    color: var(--sc-danger-ink);
    background: var(--sc-danger-soft);
    border-color: var(--sc-danger-line);
  }
  .cb {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-md);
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
  .foot {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
  }
  .btns {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
  }
</style>
