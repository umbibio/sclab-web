<!-- Text that may hold glossary terms (src/lib/glossary.ts): each term a Term (underlined at its first appearance in the
     panel). `plain`: a button, chip, table cell or header: no underline (put use:glossaryHover on the control for the
     tooltip). Outside a panel's glossary scope the text is plain. -->
<script lang="ts">
  import { splitTerms } from '../../glossary';
  import { currentScope } from '../../state/glossary.svelte';
  import Term from './Term.svelte';

  let { text, plain = false }: { text: string; plain?: boolean } = $props();

  const scoped = currentScope() !== null;
  const segs = $derived(plain || !scoped ? [{ text }] : splitTerms(text));
</script>

{#each segs as s, i (`${i}:${s.text}`)}{#if s.entry}<Term entry={s.entry} text={s.text} />{:else}{s.text}{/if}{/each}
