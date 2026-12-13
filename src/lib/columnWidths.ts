/** What a column needs, in pixels: its widest text and its longest single word (both padding included). */
export interface ColumnNeed {
  /** The widest value on one line. */
  max: number;
  /** The longest word: narrower than this, words break across lines. */
  min: number;
  /** Fixed width (icon columns): taken as is. */
  fixed?: number;
}

/**
 * Splits `total` pixels between the columns in proportion to each column's
 * widest text, so every column is visible and long text wraps. A column whose
 * share would be narrower than its longest word gets that word's width and the
 * rest is shared again in the same proportion. When even the longest words
 * cannot all fit, the same proportion holds with a smaller floor per column,
 * and words too long for their column break across lines.
 */
export function allocateWidths(needs: ColumnNeed[], total: number): number[] {
  const fixedTotal = needs.reduce((s, n) => s + (n.fixed ?? 0), 0);
  const space = Math.max(0, total - fixedTotal);
  const free = needs.map((n, i) => (n.fixed === undefined ? i : -1)).filter((i) => i >= 0);
  const out = needs.map((n) => n.fixed ?? 0);
  if (!free.length) return out;

  const minTotal = free.reduce((s, i) => s + needs[i]!.min, 0);
  // When even the longest words cannot all fit, the longest ones are cut down
  // to a common cap (and break across lines), the cap as high as it can be
  // while leaving a little space to share by text width.
  const floorCap = minTotal > space ? capFor(free.map((i) => needs[i]!.min), space * 0.95) : Infinity;
  const floor = (i: number) => Math.min(needs[i]!.min, floorCap);

  const pinned = new Set<number>();
  for (;;) {
    const open = free.filter((i) => !pinned.has(i));
    const left = space - [...pinned].reduce((s, i) => s + floor(i), 0);
    const maxTotal = open.reduce((s, i) => s + Math.max(needs[i]!.max, 1), 0);
    let changed = false;
    for (const i of open) {
      const share = (Math.max(needs[i]!.max, 1) / maxTotal) * left;
      if (share < floor(i)) {
        pinned.add(i);
        changed = true;
      }
      out[i] = share;
    }
    if (!changed || pinned.size === free.length) break;
  }
  for (const i of pinned) out[i] = floor(i);
  return out;
}

/** The largest cap c with sum(min(x, c)) <= target. */
function capFor(values: number[], target: number): number {
  let lo = 0;
  let hi = Math.max(...values);
  for (let k = 0; k < 30; k++) {
    const mid = (lo + hi) / 2;
    if (values.reduce((s, x) => s + Math.min(x, mid), 0) <= target) lo = mid;
    else hi = mid;
  }
  return lo;
}
