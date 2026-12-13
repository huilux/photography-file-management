import path from 'node:path';
import type { FileDescriptor } from '../../shared/contracts';
import { comparisonKey, normalizeExtensionList } from '../../shared/media-formats';
import { naturalCollator } from './filesystem';

export interface SidecarOwnership {
  attached: Map<string, FileDescriptor[]>;
  ambiguous: Map<string, FileDescriptor[]>;
}

function push(map: Map<string, FileDescriptor[]>, key: string, file: FileDescriptor): void {
  const existing = map.get(key);
  if (existing) existing.push(file);
  else map.set(key, [file]);
}

function unique(files: readonly FileDescriptor[]): FileDescriptor[] {
  return [...new Map(files.map((file) => [file.path, file])).values()];
}

/** Index media from one directory; callers retain their own manual resolution policy. */
export function createSidecarMatcher(media: readonly FileDescriptor[]) {
  const byName = new Map<string, FileDescriptor[]>();
  const byStem = new Map<string, FileDescriptor[]>();
  for (const file of media) {
    push(byName, comparisonKey(file.name), file);
    push(byStem, comparisonKey(file.stem), file);
  }
  return (sidecar: FileDescriptor): FileDescriptor[] => {
    const base = sidecar.name.slice(0, -(sidecar.extension.length + 1));
    // darktable versions use e.g. PANA4100_01.RW2.xmp for PANA4100.RW2.
    const version = /^(.*)_[0-9]+\.([^.]+)$/u.exec(base);
    const versionedName = version ? `${version[1]}.${version[2]}` : null;
    const exact = unique([
      ...(byName.get(comparisonKey(base)) ?? []),
      ...(versionedName ? byName.get(comparisonKey(versionedName)) ?? [] : []),
    ]);
    if (exact.length) return exact;
    const stem = unique(byStem.get(comparisonKey(base)) ?? []);
    const raw = stem.filter(file => file.kind === 'raw');
    return raw.length === 1 ? raw : stem;
  };
}

/** Resolve sidecars only against media in the same directory. Ambiguous owners stay explicit. */
export function matchSidecars(
  files: readonly FileDescriptor[],
  extensions: readonly string[],
): SidecarOwnership {
  const sidecarExtensions = new Set(normalizeExtensionList(extensions));
  const byDirectory = new Map<string, FileDescriptor[]>();
  for (const file of files) push(byDirectory, path.dirname(file.path), file);

  const attached = new Map<string, FileDescriptor[]>();
  const ambiguous = new Map<string, FileDescriptor[]>();
  for (const directoryFiles of byDirectory.values()) {
    const media = directoryFiles.filter(file => !sidecarExtensions.has(file.extension));
    const candidatesFor = createSidecarMatcher(media);
    for (const sidecar of directoryFiles) {
      if (!sidecarExtensions.has(sidecar.extension)) continue;
      const candidates = candidatesFor(sidecar);
      if (candidates.length === 1) {
        push(attached, candidates[0].path, sidecar);
      } else if (candidates.length > 1) {
        for (const candidate of candidates) push(ambiguous, candidate.path, sidecar);
      }
    }
  }

  for (const map of [attached, ambiguous]) {
    for (const sidecars of map.values()) {
      sidecars.sort((a, b) => naturalCollator.compare(a.path, b.path));
    }
  }
  return { attached, ambiguous };
}
