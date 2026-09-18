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
    const mediaByName = new Map<string, FileDescriptor[]>();
    const mediaByStem = new Map<string, FileDescriptor[]>();
    const sidecars: FileDescriptor[] = [];
    for (const file of directoryFiles) {
      if (sidecarExtensions.has(file.extension)) {
        sidecars.push(file);
      } else {
        push(mediaByName, comparisonKey(file.name), file);
        push(mediaByStem, comparisonKey(file.stem), file);
      }
    }

    for (const sidecar of sidecars) {
      const base = sidecar.name.slice(0, -(sidecar.extension.length + 1));
      // darktable versions use e.g. PANA4100_01.RW2.xmp for PANA4100.RW2.
      const version = /^(.*)_[0-9]+\.([^.]+)$/u.exec(base);
      const versionedName = version ? `${version[1]}.${version[2]}` : null;
      let candidates = unique([
        ...(mediaByName.get(comparisonKey(base)) ?? []),
        ...(versionedName ? mediaByName.get(comparisonKey(versionedName)) ?? [] : []),
      ]);
      if (candidates.length === 0) {
        const stemCandidates = unique(mediaByStem.get(comparisonKey(base)) ?? []);
        const rawCandidates = stemCandidates.filter((candidate) => candidate.kind === 'raw');
        candidates = rawCandidates.length === 1 ? rawCandidates : stemCandidates;
      }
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
