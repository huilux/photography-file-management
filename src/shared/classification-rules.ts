import type { ClassificationRule, ExtensionCount } from './contracts';
import { normalizeExtensionList, RAW_EXTENSIONS } from './media-formats';

export const DEFAULT_CLASSIFICATION_RULES: ClassificationRule[] = [
  { id: 'jpg', folderName: 'JPG', extensions: ['JPG', 'JPEG', 'JPE'] },
  { id: 'raw', folderName: 'RAW', extensions: [...RAW_EXTENSIONS] },
  { id: 'mov', folderName: 'MOV', extensions: ['MOV'] },
  { id: 'mp4', folderName: 'MP4', extensions: ['MP4'] },
];

export function validateClassificationFolder(value: string): string | null {
  if (!value.trim()) return '目标路径不能为空';
  if (value.length > 1024 || /[\\:\u0000-\u001f\u007f]/u.test(value)) return '请使用 / 分隔的相对目录路径';
  if (value.split('/').some((part) => !part.trim() || part === '.' || part === '..' || part.length > 255)) {
    return '目录路径不能包含空层级、. 或 ..';
  }
  return null;
}

export function validateClassificationRules(rules: ClassificationRule[]): string | null {
  const claimed = new Set<string>();
  for (const rule of rules) {
    const error = validateClassificationFolder(rule.folderName);
    if (error) return error;
    const extensions = normalizeExtensionList(rule.extensions);
    if (!extensions.length) return '每条规则至少填写一个后缀';
    for (const extension of extensions) {
      if (claimed.has(extension)) return `后缀 ${extension} 只能分配到一个目标目录`;
      claimed.add(extension);
    }
  }
  return null;
}

/** Suggestions only cover configured extensions that are present in the selected scope. */
export function suggestClassificationRules(available: ExtensionCount[], defaults: ClassificationRule[]): ClassificationRule[] {
  const present = new Set(available.map((item) => item.extension));
  return defaults.map((rule) => ({
    ...rule,
    extensions: normalizeExtensionList(rule.extensions).filter((extension) => present.has(extension)),
  })).filter((rule) => rule.extensions.length > 0);
}
