<!-- The keyboard shortcuts as groups of rows (util/shortcuts.ts): the "?" dialog and Settings › Keyboard. A row: the
     action in sentence case, then its keys as chips with the text between them muted. -->
<script lang="ts">
  import { keyParts, SHORTCUT_GROUPS, type ShortcutGroup } from '../../util/shortcuts';
  import { isMac } from '../../util/keys';

  let { groups = SHORTCUT_GROUPS, mac = isMac(), columns = 2 }: { groups?: readonly ShortcutGroup[]; mac?: boolean; columns?: number } = $props();
</script>

<div class="list" style:column-count={columns} data-shortcuts-list>
  {#each groups as g (g.id)}
    <section class="group" aria-labelledby="sc-keys-{g.id}" data-shortcuts-group={g.id}>
      <h3 id="sc-keys-{g.id}">{g.title}{#if g.note}<span class="note"> ({g.note})</span>{/if}</h3>
      <dl>
        {#each g.rows as row (row.action)}
          <div class="row">
            <dt>{row.action}</dt>
            <dd>
              {#each keyParts(row.keys, mac) as p, i (i)}{#if 'k' in p}<kbd>{p.k}</kbd>{:else}<span class="sep">{p.t}</span>{/if}{/each}
            </dd>
          </div>
        {/each}
      </dl>
      {#if g.foot}<p class="foot">{g.foot}</p>{/if}
    </section>
  {/each}
</div>

<style>
  .list {
    column-gap: var(--sc-s-6);
  }
  .group {
    break-inside: avoid;
    margin: 0 0 var(--sc-s-4);
  }
  h3 {
    margin: 0 0 var(--sc-s-2);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
    color: var(--sc-ink);
  }
  .note {
    font-weight: var(--sc-fw-regular, 400);
    color: var(--sc-muted);
  }
  dl {
    margin: 0;
  }
  .row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--sc-s-3);
    padding: 3px 0;
    border-bottom: 1px solid var(--sc-line-soft);
  }
  dt {
    flex: 1 1 auto;
    min-width: 0;
    color: var(--sc-ink-2);
  }
  dd {
    flex: 0 1 auto;
    margin: 0;
    text-align: right;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  kbd {
    display: inline-block;
    box-sizing: border-box;
    min-width: 18px;
    padding: 0 4px;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface-2);
    font-family: var(--sc-font-mono);
    font-size: 11px;
    line-height: 16px;
    text-align: center;
    color: var(--sc-ink);
    white-space: nowrap;
  }
  .sep {
    white-space: pre-wrap;
  }
  .foot {
    margin: var(--sc-s-1, 4px) 0 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
</style>
