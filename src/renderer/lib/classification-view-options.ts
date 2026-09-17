import type { AppPreferences } from '../../shared/contracts';

type ClassificationViewOptions = Required<Pick<NonNullable<AppPreferences['classification']>,
  'fileSortField' | 'fileSortDirection' | 'timeLapseLayout'>>;

const storageKey = 'photography.classification.viewOptions';

export function readClassificationViewOptions(): Partial<ClassificationViewOptions> {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const value = JSON.parse(raw) as Partial<ClassificationViewOptions>;
    return {
      fileSortField: value.fileSortField === 'name' || value.fileSortField === 'capture' || value.fileSortField === 'modified'
        ? value.fileSortField : undefined,
      fileSortDirection: value.fileSortDirection === 'asc' || value.fileSortDirection === 'desc'
        ? value.fileSortDirection : undefined,
      timeLapseLayout: value.timeLapseLayout === 'preserve' || value.timeLapseLayout === 'flat'
        ? value.timeLapseLayout : undefined,
    };
  } catch {
    return {};
  }
}

export function rememberClassificationViewOption(patch: Partial<ClassificationViewOptions>): boolean {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify({ ...readClassificationViewOptions(), ...patch }));
    return true;
  } catch {
    return false;
  }
}
