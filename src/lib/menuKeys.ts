// Arrow keys in a menu (the dataset switcher): the item to focus next. Pure (scripts/test-dataset-switcher-ui.mjs).

/** ↓ and ↑ move one (around the ends), Home and End to the first and last; any other key: null (not ours). `at` -1:
 *  nothing focused yet (↓ goes to the first, ↑ to the last). */
export function menuStep(at: number, count: number, key: string): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowDown':
      return at < 0 ? 0 : (at + 1) % count;
    case 'ArrowUp':
      return at < 0 ? count - 1 : (at - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}
