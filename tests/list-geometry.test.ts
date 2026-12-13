import { expect, test } from 'vitest';
import { ListGeometry } from '../src/renderer/lib/list-geometry';

test('连续列表在变高行的边界、末尾和空集定位', () => {
  const layout = new ListGeometry(4, 40);
  expect(layout.measure([[1, 130], [2, 28], [3, 0]])).toBe(true);
  expect(layout.height).toBe(238);
  expect([0, 40, 169, 170, 198, 238].map(y => layout.at(y))).toEqual([0, 1, 1, 2, 3, 3]);
  expect(layout.measure([[1, 130]])).toBe(false);
  layout.measure([[1, 40]]);
  expect(layout.height).toBe(148);
  expect(new ListGeometry(0, 36).range(0, 500)).toEqual({ begin: 0, end: 0 });
});

test('两万项混合高度可直接跳到底部，滚动窗口始终覆盖视口且不全量挂载', () => {
  const layout = new ListGeometry(20_000, 46);
  layout.measure(Array.from({length: 400}, (_, i) => [i * 50, 165] as const));
  for (const y of [0, 10235, 226060, 707016, layout.height - 712]) {
    const {begin,end} = layout.range(y,712);
    expect(layout.top(begin)).toBeLessThanOrEqual(y);
    expect(layout.top(end)).toBeGreaterThanOrEqual(y + 712);
    expect(end - begin).toBeLessThan(50);
  }
  expect(layout.range(layout.height - 712,712).end).toBe(20_000);
});
