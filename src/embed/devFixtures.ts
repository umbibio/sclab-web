// Dev server only (`npm run dev:embed`): https://data.example.org/<path> is read from the local fixtures that
// vite.embed.config.ts serves at /@fixtures/ (scripts/gen-zarr-fixtures.py). The address check still runs on the
// https address; the production build has no such mapping (import.meta.env.DEV is false there and this is dropped).
import type { FetchLike } from '../../packages/anndata-zarr/src/index';

export const DEV_FIXTURE_HOST = 'https://data.example.org/';

export function devFetch(): FetchLike | undefined {
  if (!import.meta.env.DEV) return undefined;
  return (input, init) => fetch(input.startsWith(DEV_FIXTURE_HOST) ? `/@fixtures/${input.slice(DEV_FIXTURE_HOST.length)}` : input, init);
}
