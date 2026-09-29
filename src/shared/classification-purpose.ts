import { normalizeExtensionList } from './media-formats';
import type { ClassificationExclusion, ClassificationAssignment, ClassificationPurpose, ClassificationPurposeConfig, ProxyFolderRule, TimeLapseGroup } from './contracts';
import { validateClassificationFolder } from './classification-rules';

export const DEFAULT_PURPOSE_CONFIG: ClassificationPurposeConfig = {
  proxyTarget: 'Video/_Proxy', timeLapseTarget: 'TimeLapse',
  proxyRules: [{ id: 'proxy', pattern: 'PROXY', match: 'contains', caseSensitive: false }],
};
export const PURPOSE_LABELS: Record<ClassificationPurpose, string> = {
  ordinary: '普通素材', proxy: '代理视频', timelapse: '延时摄影', skip: '暂不处理',
};
export function withinFolder(folder: string, value: string): boolean {
  return folder === value || value.startsWith(folder === '/' ? '/' : `${folder}/`);
}
export function matchesProxyFolder(name: string, rule: ProxyFolderRule): boolean {
  if (!rule.pattern.trim()) return false;
  const value = rule.caseSensitive ? name : name.toLocaleUpperCase('en-US');
  const pattern = rule.caseSensitive ? rule.pattern : rule.pattern.toLocaleUpperCase('en-US');
  if (rule.match === 'equals') return value === pattern;
  if (rule.match === 'contains') return value.includes(pattern);
  // Bounded dynamic programming avoids regex backtracking for user-defined wildcards.
  const characters = Array.from(value);
  let previous = Array(characters.length + 1).fill(false) as boolean[]; previous[0] = true;
  for (const token of Array.from(pattern)) {
    const next = Array(characters.length + 1).fill(false) as boolean[];
    if (token === '*') next[0] = previous[0];
    for (let index = 1; index <= characters.length; index++) {
      next[index] = token === '*' ? previous[index] || next[index - 1]
        : previous[index - 1] && (token === '?' || token === characters[index - 1]);
    }
    previous = next;
  }
  return previous[characters.length];
}
export interface ResolvedPurpose {
  purpose: ClassificationPurpose;
  base: string;
  timeLapseGroupId?: string;
  reason: string;
}
/** File override > direct-directory override > nearest manual folder override > first matching proxy ancestor (descendants inherit its base). */
export function resolveClassificationPurpose(root: string, directory: string, file: string | undefined,
  assignments: readonly ClassificationAssignment[], config: ClassificationPurposeConfig): ResolvedPurpose {
  const exact = file && assignments.find((item) => item.scope === 'file' && item.path === file);
  const direct = assignments.find((item) => item.scope === 'directory' && item.path === directory);
  const manual = exact || direct || assignments.filter((item) => item.scope === 'folder' && withinFolder(item.path, directory))
    .sort((a, b) => b.path.length - a.path.length)[0];
  if (manual) return { purpose: manual.purpose, base: manual.scope === 'file' ? directory : manual.path,
    timeLapseGroupId: manual.timeLapseGroupId, reason: `手动指定：${manual.path}` };
  let current = directory;
  const ancestors: string[] = [];
  while (withinFolder(root, current)) {
    ancestors.unshift(current);
    if (current === root) break;
    current = current.slice(0, current.lastIndexOf('/')) || '/';
  }
  for (const folder of ancestors) {
    const name = folder.split('/').at(-1) ?? '';
    const match = config.proxyRules.find((rule) => matchesProxyFolder(name, rule));
    if (match) return { purpose: 'proxy', base: folder, reason: `目录规则：${match.pattern}${match.caseSensitive ? '（区分大小写）' : '（忽略大小写）'}` };
  }
  return { purpose: 'ordinary', base: root, reason: '普通后缀规则' };
}
export function validatePurposeConfig(config: ClassificationPurposeConfig): string | null {
  const pathError = validateClassificationFolder(config.proxyTarget) || validateClassificationFolder(config.timeLapseTarget);
  if (pathError) return pathError;
  if (config.proxyRules.some((rule) => !rule.pattern.trim() || /[/\\\u0000-\u001f]/u.test(rule.pattern))) return '代理规则只匹配文件夹名称，请勿包含路径分隔符或空规则';
  return null;
}
export function validateTimeLapseGroups(groups: readonly TimeLapseGroup[]): string | null {
  const ids = new Set<string>(); const names = new Set<string>();
  for (const group of groups) {
    if (validateClassificationFolder(group.name) || group.name.includes('/')) return '延时组名称应是一个有效的文件夹名称';
    if (group.sequenceNaming && group.layout !== 'flat') return '连续编号需要合并同层，以便形成可用于视频的文件序列';
    if (ids.has(group.id) || names.has(group.name.toLocaleUpperCase('en-US'))) return '延时组名称不能重复，请加入已有组或使用不同名称';
    ids.add(group.id); names.add(group.name.toLocaleUpperCase('en-US'));
  }
  return null;
}

/** Exclusions are inherited and take priority over all purpose assignments. */
export function classificationExcludedExtensions(directory: string, rules: readonly ClassificationExclusion[]): Set<string> {
  return new Set(rules.filter((rule) => withinFolder(rule.path, directory)).flatMap((rule) => normalizeExtensionList(rule.extensions)));
}
