// Find genes' Regex mode, off the page's thread: a pattern that backtracks for ever is ended with this worker
// (geneFind.ts, RegexSearch).
import { searchRegex, type FindTable, type FromWorker, type ToWorker } from './geneFind.ts';

let table: FindTable = { ids: [], names: [] };

const send = (m: FromWorker) => (self as unknown as { postMessage(m: FromWorker): void }).postMessage(m);

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === 'table') {
    table = m.table;
    return;
  }
  send({ type: 'start', id: m.id });
  send({ type: 'done', id: m.id, ...searchRegex(table, m.pattern, m.fields, m.marked) });
};
