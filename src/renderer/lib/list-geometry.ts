/** Prefix offsets for a single scrollable projection. Unmounted rows use an estimate. */
export class ListGeometry {
  private readonly heights: Float64Array;
  private readonly offsets: Float64Array;

  constructor(readonly count: number, readonly estimate: number) {
    this.heights = new Float64Array(count).fill(estimate);
    this.offsets = new Float64Array(count + 1);
    for (let i = 0; i <= count; i++) this.offsets[i] = i * estimate;
  }

  get height() { return this.offsets[this.count]; }

  top(index: number) { return this.offsets[index]; }

  /** The item containing y, clamped to the last item at the bottom edge. */
  at(y: number) {
    let lo = 0, hi = this.count;
    while (lo + 1 < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (this.offsets[mid] <= y) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  measure(batch: Iterable<readonly [number, number]>) {
    let first = this.count;
    for (const [i, height] of batch) {
      if (i < 0 || i >= this.count || !(height > 0) || !Number.isFinite(height)
        || Math.abs(this.heights[i] - height) < 0.1) continue;
      this.heights[i] = height;
      first = Math.min(first, i);
    }
    // Once per batch, never on an ordinary scroll. This also accounts for wrapped paths.
    for (let i = first; i < this.count; i++) this.offsets[i + 1] = this.offsets[i] + this.heights[i];
    return first < this.count;
  }

  range(top: number, viewport: number) {
    const height = Math.max(1, viewport);
    const overscan = Math.max(this.estimate * 4, Math.min(height, 480));
    return {
      begin: this.at(top - overscan),
      end: Math.min(this.count, this.at(top + height + overscan) + 1),
    };
  }
}
