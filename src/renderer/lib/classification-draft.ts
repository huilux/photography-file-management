import { isIncompleteScanWarning } from '../../shared/scan-warnings';
import type { PurposeEditorDraft } from '../components/ClassificationPurposeEditor';
import type { AppPreferences, ClassificationAssignment, ClassificationRule, DirectoryListing, SourceFolderNode, TimeLapseGroup } from '../../shared/contracts';

export interface ClassificationDraft {
  root: string; selectedFolders: Set<string>; expanded: Set<string>; includeRootFiles: boolean;
  assignments: ClassificationAssignment[]; timeLapseGroups: TimeLapseGroup[]; activeFolder: string;
  rules: ClassificationRule[]; keepEmptySourceFolders: boolean;
  purposeEditor?: { directory: string; form: PurposeEditorDraft };
}
export function createClassificationDraft(preferences: AppPreferences): ClassificationDraft {
  return { root: '', selectedFolders: new Set(), expanded: new Set(), includeRootFiles: true, assignments: [], timeLapseGroups: [],
    activeFolder: '', rules: [], keepEmptySourceFolders: preferences.classification?.keepEmptySourceFolders ?? true };
}

/** Revalidate path-based editing intent; no scan snapshot or execution authorization is retained. */
export async function revalidateClassificationDraft(draft: ClassificationDraft, tree: SourceFolderNode[], list: (path: string) => Promise<DirectoryListing>) {
  const directories = new Set([draft.root]);
  const visit = (nodes: SourceFolderNode[]) => { for (const node of nodes) { directories.add(node.path); visit(node.children); } };
  visit(tree);
  const assignments = draft.assignments.filter(item => directories.has(item.scope === 'file' ? item.path.slice(0, item.path.lastIndexOf('/')) : item.path));
  const filePaths = new Set(assignments.filter(item => item.scope === 'file').map(item => item.path));
  const parents = [...new Set([...filePaths].map(path => path.slice(0, path.lastIndexOf('/'))))];
  const validFiles = new Set<string>(); let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(4, parents.length) }, async () => {
    while (cursor < parents.length) {
      const listing = await list(parents[cursor++]);
      if (listing.warnings.some(isIncompleteScanWarning)) throw new Error('文件用途草稿尚未完整核对，请重新读取目录');
      for (const file of listing.files) if (filePaths.has(file.path) && !file.name.startsWith('.')) validFiles.add(file.path);
    }
  }));
  const selectedFolders = new Set([...draft.selectedFolders].filter(path => directories.has(path) && path !== draft.root));
  const validAssignments = assignments.filter(item => item.scope !== 'file' || validFiles.has(item.path));
  return {
    draft: { ...draft, selectedFolders, assignments: validAssignments,
      purposeEditor: draft.purposeEditor && directories.has(draft.purposeEditor.directory)
        ? { ...draft.purposeEditor, form: { ...draft.purposeEditor.form, sourceOrder: draft.purposeEditor.form.sourceOrder.filter(path => directories.has(path)) } } : undefined,
      expanded: new Set([...draft.expanded].filter(path => directories.has(path))),
      activeFolder: directories.has(draft.activeFolder) ? draft.activeFolder : draft.root,
      timeLapseGroups: draft.timeLapseGroups.map(group => ({ ...group, sourceOrder: group.sourceOrder?.filter(path => directories.has(path)) })),
    },
    removed: draft.selectedFolders.size - selectedFolders.size + draft.assignments.length - validAssignments.length,
  };
}
