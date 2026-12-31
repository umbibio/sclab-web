// The fake gene info host for development (dev-gene-host.mjs) and the mock's genes= URL switch (mockGeneSwitch.ts):
// the host's index, meta.json and tables (checksums as listed, HEAD sizes, CORS), its modes (slow, fail, big, index
// down; /_mode and flags, bad values refused); the switch's parsing; the mock's ids match the host's tables.
// Synthetic data only.
//   node scripts/test-gene-host.mjs
import { gunzipSync } from 'node:zlib';
import { applyMode, parseFlags, startGeneHost, BIG } from './dev-gene-host.mjs';
import { H116, HUMAN_SAME, S67, S68, humanId, idOf, sha } from './gene-host-fixtures.mjs';
import { MIXED_HUMAN, MOCK_HOST_PARASITE, mixedHumanId, parseMockGenes } from '../src/lib/backend/mockGeneSwitch.ts';

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const throws = (f, re, what) => {
  n++;
  try {
    f();
  } catch (e) {
    if (re.test(String(e.message))) return;
    throw new Error(`FAILED: ${what}: ${e.message}`);
  }
  throw new Error(`FAILED: ${what}: no error`);
};

// ---------------------------------------------------------------- the switch
eq(parseMockGenes('?backend=mock&genes=ids'), 'ids', 'genes=ids');
eq(parseMockGenes('?genes=mixed&backend=mock'), 'mixed', 'genes=mixed, any order');
eq(parseMockGenes('?backend=mock&genes=aliases'), 'aliases', 'genes=aliases');
eq(parseMockGenes('?backend=mock&genes=symbols'), 'symbols', 'genes=symbols');
eq(parseMockGenes('?backend=mock'), null, 'not given');
eq(parseMockGenes('?backend=mock&genes=human'), null, 'not a layout');
eq(parseMockGenes('?genes=ids'), null, 'not the mock backend');
eq(parseMockGenes(''), null, 'no query');
eq(mixedHumanId(0) === humanId(0) && mixedHumanId(HUMAN_SAME - 1) === humanId(HUMAN_SAME - 1) && MIXED_HUMAN > HUMAN_SAME, true, 'genes=mixed: the human ids are the host\'s');
eq(MOCK_HOST_PARASITE.components.map((c) => c.genome), ['builtin:GRCh38', 'builtin:ME49'], 'genes=mixed: the reference\'s genomes');
console.log('ok the genes= switch');

// ---------------------------------------------------------------- flags and modes
eq(parseFlags(['--port=0', '--tables=slow', 'x', '--index=down']), { port: '0', tables: 'slow', index: 'down' }, 'flags');
eq(applyMode({ tables: 'ok', index: 'ok', hosted: 'all', slow: 8 }, { tables: 'big', slow: '2' }), { tables: 'big', index: 'ok', hosted: 'all', slow: 2 }, 'mode from flags');
eq(applyMode({ tables: 'ok' }, new URLSearchParams('tables=big,slow&hosted=human')), { tables: 'big,slow', hosted: 'human' }, 'tables combined; hosted');
eq(applyMode({ tables: 'big' }, new URLSearchParams('tables=ok')), { tables: 'ok' }, 'tables=ok clears');
eq(applyMode({ tables: 'big', index: 'down', hosted: 'none', slow: 8 }, new URLSearchParams('reset')), { tables: 'ok', index: 'ok', hosted: 'all', slow: 8 }, '?reset');
throws(() => applyMode({}, new URLSearchParams('tables=fast')), /tables must be one of ok, slow, fail, big/, 'an unknown tables mode');
throws(() => applyMode({}, new URLSearchParams('index=gone')), /index must be one of ok, down/, 'an unknown index mode');
throws(() => applyMode({}, new URLSearchParams('tables=big,fast')), /tables must be/, 'an unknown one among several');
throws(() => applyMode({}, new URLSearchParams('hosted=mouse')), /hosted must be one of all, human, toxo, none/, 'an unknown hosted mode');
throws(() => applyMode({}, new URLSearchParams('slow=0')), /slow must be/, 'slow 0');
console.log('ok flags and modes');

// ---------------------------------------------------------------- the host
const host = await startGeneHost({ port: 0, mode: { slow: '0.5' } });
try {
  const base = host.url;
  const origin = base.replace(/\/v1$/, '');
  eq(/^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(base), true, 'a local base, …/v1');
  let r = await fetch(`${base}/index.json`);
  eq([r.status, r.headers.get('access-control-allow-origin')], [200, '*'], 'index.json, CORS open');
  const idx = await r.json();
  eq(idx.genomes.map((g) => [g.source, g.genome, g.latest ?? null]), [['Ensembl', 'Homo_sapiens.GRCh38', 116], ['ToxoDB', 'TgondiiME49', 68], ['Ensembl', 'Madeup_species.SYN1', 116], ['ToxoDB', 'TgondiiBROKEN', null]], 'the index: human, ME49, the made-up Ensembl genome, an entry without a stem');
  for (const stem of [S68, S67, H116]) {
    const meta = await (await fetch(`${base}/${stem}/${stem}.meta.json`)).json();
    for (const kind of ['genes', 'aliases']) {
      const name = `${stem}.${kind}.tsv.gz`;
      const body = Buffer.from(await (await fetch(`${base}/${stem}/${name}`)).arrayBuffer());
      eq(sha(body), meta.files[name], `${name}: the checksum meta.json lists`);
      const head = await fetch(`${base}/${stem}/${name}`, { method: 'HEAD' });
      eq(Number(head.headers.get('content-length')), body.length, `${name}: HEAD's size`);
    }
  }
  const m68 = await (await fetch(`${base}/${S68}/${S68}.meta.json`)).json();
  const m67 = await (await fetch(`${base}/${S67}/${S67}.meta.json`)).json();
  eq([m68.counts.aliases.old_id > 0, m67.counts.aliases.total], [true, 0], '68 full, 67 an empty alias table');
  const genes = gunzipSync(Buffer.from(await (await fetch(`${base}/${S68}/${S68}.genes.tsv.gz`)).arrayBuffer())).toString().split('\n');
  eq([genes[0], genes[1].split('\t')[0]], ['gene_id\tname\tdescription\tbiotype', idOf(0)], 'the ME49 table: the mock\'s ids');
  eq((await fetch(`${base}/nope/nope.genes.tsv.gz`)).status, 404, 'an unknown table: 404');

  // modes
  eq(await (await fetch(`${origin}/_mode?tables=big`)).json(), { tables: 'big', index: 'ok', hosted: 'all', slow: 0.5 }, '/_mode?tables=big');
  r = await fetch(`${base}/${S68}/${S68}.genes.tsv.gz`, { method: 'HEAD' });
  eq(Number(r.headers.get('content-length')), BIG, 'big: HEAD says 15 MB');
  await fetch(`${origin}/_mode?tables=fail`);
  eq((await fetch(`${base}/${S68}/${S68}.genes.tsv.gz`)).status, 503, 'fail: a table answers 503');
  eq((await fetch(`${base}/${S68}/${S68}.genes.tsv.gz`, { method: 'HEAD' })).status, 200, 'fail: HEAD still works');
  await fetch(`${origin}/_mode?tables=big,slow`);
  r = await fetch(`${base}/${S68}/${S68}.genes.tsv.gz`, { method: 'HEAD' });
  eq(Number(r.headers.get('content-length')), BIG, 'big,slow: HEAD says 15 MB');
  const t0 = Date.now();
  const slow = Buffer.from(await (await fetch(`${base}/${S68}/${S68}.aliases.tsv.gz`)).arrayBuffer());
  eq([Date.now() - t0 >= 400, sha(slow) === m68.files[`${S68}.aliases.tsv.gz`]], [true, true], 'slow (with big): streamed over the set seconds, whole');
  await fetch(`${origin}/_mode?index=down`);
  eq((await fetch(`${base}/index.json`)).status, 404, 'index=down: 404');
  eq((await fetch(`${origin}/_mode?tables=nope`)).status, 400, '/_mode: a bad value refused');
  await fetch(`${origin}/_mode?index=ok&hosted=human`);
  eq((await (await fetch(`${base}/index.json`)).json()).genomes.map((g) => g.genome), ['Homo_sapiens.GRCh38'], 'hosted=human: Homo sapiens only');
  await fetch(`${origin}/_mode?hosted=toxo`);
  eq((await (await fetch(`${base}/index.json`)).json()).genomes.map((g) => g.genome), ['TgondiiME49', 'Madeup_species.SYN1', 'TgondiiBROKEN'], 'hosted=toxo: no human');
  await fetch(`${origin}/_mode?hosted=none`);
  eq((await (await fetch(`${base}/index.json`)).json()).genomes, [], 'hosted=none: an empty index');
  eq(await (await fetch(`${origin}/_mode?reset`)).json(), { tables: 'ok', index: 'ok', hosted: 'all', slow: 0.5 }, '/_mode?reset');
  eq((await fetch(`${base}/index.json`)).status, 200, 'reset: the index again');
  console.log('ok the host: index, meta, tables, HEAD, modes');
} finally {
  await host.close();
}

console.log(`test-gene-host: ${n} checks passed`);
