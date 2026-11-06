import { expect, test } from 'vitest';
import type { FileDescriptor } from '../src/shared/contracts';
import { createSidecarMatcher, matchSidecars } from '../src/main/services/sidecars';
function file(name: string, directory = '/media'): FileDescriptor {
  const extension = name.split('.').at(-1)!.toUpperCase();
  return { path: `${directory}/${name}`, name, stem: name.slice(0, -(extension.length + 1)), extension,
    kind: extension === 'RW2' ? 'raw' : 'image', size: 1, mtimeMs: 1, identity: { size: 1, mtimeMs: 1, ino: 1, dev: 1 } };
}

test('indexed matching preserves exact and versioned ambiguity, RAW priority and literal special characters', () => {
  const raw = file('Photo[1]+.RW2'), jpg = file('Photo[1]+.JPG'), versioned = file('Photo[1]+_01.RW2');
  const match = createSidecarMatcher([raw, jpg, versioned]);
  expect(match(file('photo[1]+.rw2.xmp'))).toEqual([raw]);
  expect(match(file('Photo[1]+.xmp'))).toEqual([raw]);
  expect(match(file('Photo[1]+_01.RW2.xmp'))).toEqual([versioned, raw]);
  expect(match(file('Photo11_01.RW2.xmp'))).toEqual([]);
  expect(createSidecarMatcher([jpg, file('Photo[1]+.PNG')])(file('Photo[1]+.xmp'))).toHaveLength(2);
  const otherRaw = file('Photo[1]+.RW2', '/other');
  const ownership = matchSidecars([raw, file('Photo[1]+.xmp'), otherRaw, file('Photo[1]+.xmp', '/other')], ['XMP']);
  expect(ownership.attached.get(raw.path)?.map(item => item.path)).toEqual(['/media/Photo[1]+.xmp']);
});

test('10,000 sidecars reuse the media index without rereading every media name or stem', () => {
  let nameReads = 0, stemReads = 0;
  const media = Array.from({ length: 10000 }, (_, i) => {
    const entry = file(`IMG_${i}.RW2`), { name, stem } = entry;
    return { ...entry, get name() { nameReads++; return name; }, get stem() { stemReads++; return stem; } };
  });
  const match = createSidecarMatcher(media);
  for (let i = 0; i < media.length; i++) expect(match(file(`IMG_${i}_01.RW2.xmp`))[0]).toBe(media[i]);
  expect(nameReads).toBe(10000); expect(stemReads).toBe(10000);
});
