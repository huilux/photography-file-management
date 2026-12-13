import path from 'node:path';
import { z } from 'zod';
import { normalizeExtension } from '../shared/media-formats';
import { validateClassificationRules } from '../shared/classification-rules';
import { validatePurposeConfig } from '../shared/classification-purpose';

export const absolutePathSchema = z
  .string()
  .min(1)
  .max(32_768)
  .refine((value) => !value.includes('\0'), '路径不能包含 NUL 字符')
  .refine((value) => path.isAbsolute(value), '必须使用绝对路径')
  .transform((value) => path.resolve(value));

const extensionSchema = z
  .string()
  .max(32)
  .transform(normalizeExtension)
  .refine(Boolean, '文件后缀不能为空')
  .refine((value) => /^[\p{L}\p{N}_+-]+$/u.test(value), '文件后缀格式无效');

const extensionListSchema = z
  .array(extensionSchema)
  .max(256)
  .transform((values) => [...new Set(values)]);

const nonEmptyExtensionListSchema = z
  .array(extensionSchema)
  .min(1)
  .max(256)
  .transform((values) => [...new Set(values)]);

export const workspaceSchema = z.enum([
  'reconcile',
  'browser',
  'classify',
  'import',
  'duplicates',
  'settings',
]);

const classificationRuleSchema = z.object({
  id: z.string().min(1).max(120),
  folderName: z.string().max(1024),
  extensions: nonEmptyExtensionListSchema,
}).strict();

const purposeConfigSchema = z.object({
  proxyTarget: z.string().max(1024), timeLapseTarget: z.string().max(1024),
  proxyRules: z.array(z.object({
    id: z.string().min(1).max(120), pattern: z.string().min(1).max(255),
    match: z.enum(['equals', 'contains', 'glob']), caseSensitive: z.boolean(),
  }).strict()).max(128),
}).strict().refine((value) => !validatePurposeConfig(value), '用途目录或代理识别规则无效');

export const classificationPreferencesSchema = z.object({
  excludedExtensions: extensionListSchema.optional(),
  purposeConfig: purposeConfigSchema.optional(),
  defaultRules: z.array(classificationRuleSchema).max(128)
    .refine((rules) => !validateClassificationRules(rules), '归类默认规则包含无效路径或重复后缀'),
  keepEmptySourceFolders: z.boolean(),
  fileSortField: z.enum(['name', 'capture', 'modified']).optional(),
  fileSortDirection: z.enum(['asc', 'desc']).optional(),
  timeLapseLayout: z.enum(['preserve', 'flat']).optional(),
}).strict();

export const preferencesPatchSchema = z
  .object({
    classification: classificationPreferencesSchema.partial().optional(),
    lastWorkspace: workspaceSchema.optional(),
    theme: z.enum(['dark', 'light']).optional(),
    keyboardMode: z.enum(['standard', 'vim']).optional(),
    reconcile: z
      .object({
        extensionsA: extensionListSchema.optional(),
        extensionsB: extensionListSchema.optional(),
        directoryA: absolutePathSchema.optional(),
        directoryB: absolutePathSchema.optional(),
      })
      .optional(),
    browser: z
      .object({
        root: absolutePathSchema.optional(),
        currentDirectory: absolutePathSchema.optional(),
        sortField: z.enum(['name', 'captureTime', 'modifiedTime']).optional(),
        sortDirection: z.enum(['asc', 'desc']).optional(),
      })
      .optional(),
    duplicates: z
      .object({
        root: absolutePathSchema.optional(),
        extensions: extensionListSchema.optional(),
        includeHidden: z.boolean().optional(),
      })
      .optional(),
    importer: z
      .object({
        sourceRoot: absolutePathSchema.optional(),
        destinationParent: absolutePathSchema.optional(),
        includeHidden: z.boolean().optional(),
      })
      .optional(),
    sidecarExtensions: nonEmptyExtensionListSchema.optional(),
  })
  .strict();

export const directoryChoiceSchema = z.object({
  title: z.string().trim().min(1).max(120),
  defaultPath: absolutePathSchema.optional(),
});

export const reconcileRequestSchema = z
  .object({
    taskId: z.string().uuid().optional(),
    directoryA: absolutePathSchema,
    directoryB: absolutePathSchema,
    extensionsA: nonEmptyExtensionListSchema,
    extensionsB: nonEmptyExtensionListSchema,
    sidecarExtensions: extensionListSchema,
  })
  .strict();

export const reconcileDeleteRequestSchema = z
  .object({
    taskId: z.string().uuid().optional(),
    planId: z.string().uuid(),
    paths: z.array(absolutePathSchema).min(1).max(20_000),
    mode: z.enum(['trash', 'permanent']).optional(),
  })
  .strict();

export const browserListSchema = z
  .object({
    requestId: z.string().uuid(),
    directory: absolutePathSchema,
    sidecarExtensions: extensionListSchema,
  })
  .strict();

export const thumbnailRequestSchema = z
  .object({
    requestId: z.string().uuid().optional(),
    path: absolutePathSchema,
    size: z.number().int().min(96).max(2048).default(480),
    regenerate: z.boolean().optional(),
  })
  .strict();

export const metadataRequestSchema = z.object({ path: absolutePathSchema, requestId: z.string().uuid().optional(), refresh: z.boolean().optional() }).strict();

export const detectExtensionsSchema = z
  .object({
    taskId: z.string().uuid().optional(),
    root: absolutePathSchema,
    recursive: z.boolean(),
    includeHidden: z.boolean(),
  })
  .strict();

export const openWithSchema = z.object({
  path: absolutePathSchema,
  applicationId: absolutePathSchema.nullable(),
  remember: z.boolean(),
}).strict();

export const duplicateScanSchema = z
  .object({
    scanId: z.string().uuid(),
    root: absolutePathSchema,
    extensions: nonEmptyExtensionListSchema,
    includeHidden: z.boolean(),
    sidecarExtensions: extensionListSchema.optional(),
  })
  .strict();

export const duplicateScanCancelSchema = z.string().uuid();

export const duplicateTrashSchema = z.object({
  taskId: z.string().uuid().optional(),
  scanId: z.string().uuid(),
  paths: z.array(absolutePathSchema).min(1).max(10000),
}).strict();

export const classificationPlanRequestSchema = z
  .object({
    taskId: z.string().uuid().optional(),
    includeRootFiles: z.boolean().default(true),
    exclusions: z.array(z.object({ path: absolutePathSchema, extensions: extensionListSchema }).strict()).max(1024).optional(),
    root: absolutePathSchema,
    rules: z.array(classificationRuleSchema).max(128),
    sidecarExtensions: nonEmptyExtensionListSchema,
    sidecarResolutions: z.record(absolutePathSchema, absolutePathSchema.nullable()).optional(),
    sourceFolders: z.array(absolutePathSchema).max(1024).default([]),
    keepEmptySourceFolders: z.boolean().default(true),
    purposeConfig: purposeConfigSchema.optional(),
    assignments: z.array(z.object({
      path: absolutePathSchema, scope: z.enum(['file', 'directory', 'folder']),
      purpose: z.enum(['ordinary', 'proxy', 'timelapse', 'skip']),
      timeLapseGroupId: z.string().min(1).max(120).optional(),
    }).strict()).max(100000).optional(),
    timeLapseGroups: z.array(z.object({
      id: z.string().min(1).max(120), name: z.string().min(1).max(255), layout: z.enum(['preserve', 'flat']), splitFormats: z.boolean().optional(),
      sequenceNaming: z.boolean().optional(), sourceOrder: z.array(absolutePathSchema).max(1024).optional(),
    }).strict()).max(1024).optional(),
  })
  .strict();

export const scanSourceFoldersSchema = z
  .object({
    taskId: z.string().uuid().optional(),
    root: absolutePathSchema,
    includeHidden: z.boolean().default(false),
  })
  .strict();

const importFileIdSchema = z.string().min(1).max(32_768).refine(
  (value) => !path.isAbsolute(value) && !value.split(/[\\/]/u).includes('..'),
  '文件标识必须是安全的相对路径',
);

export const importScanStartSchema = z.object({
  scanId: z.string().uuid(),
  sourceRoot: absolutePathSchema,
  destinationRoot: absolutePathSchema,
  includeHidden: z.boolean(),
}).strict();

export const importScanCancelSchema = z.string().uuid();

export const importPlanRequestSchema = z.object({
    taskId: z.string().uuid().optional(),
  scanId: z.string().uuid(),
  destinationRoot: absolutePathSchema,
  selectedFileIds: z.array(importFileIdSchema).min(1).max(20_000)
    .transform((values) => [...new Set(values)]),
  verification: z.enum(['size', 'sha256']).optional(),
}).strict();

export const importPlanIdSchema = z.string().uuid();

const identitySchema = z.object({
  size: z.number().nonnegative(),
  mtimeMs: z.number().nonnegative(),
  ino: z.number().nonnegative(),
  dev: z.number().nonnegative(),
});

export const browserTrashPlanSchema = z.object({
  taskId: z.string().uuid(), root: absolutePathSchema,
  files: z.array(z.object({ path: absolutePathSchema, identity: identitySchema.strict(), ctimeMs: z.number().nonnegative() }).strict()).min(1).max(100_000),
}).strict();
export const browserTrashExecuteSchema = z.object({ taskId: z.string().uuid(), planId: z.string().uuid() }).strict();

export const videoPlaybackRequestSchema = z.object({
  path: absolutePathSchema,
  identity: identitySchema,
  ctimeMs: z.number().nonnegative().optional(),
}).strict();

export const videoPlaybackUrlSchema = z.string().regex(/^photo-video:\/\/playback\/[\da-f-]{36}$/u);

export const originalImageUrlSchema = z.string().regex(/^photo-original:\/\/image\/[\da-f-]{36}$/u);

const classificationMoveSchema = z.object({
  id: z.string(),
  source: absolutePathSchema,
  target: absolutePathSchema,
  targetFolder: z.string(),
  kind: z.enum(['media', 'sidecar']),
  groupId: z.string(),
  timeLapseGroupId: z.string().optional(),
  follows: absolutePathSchema.optional(),
  identity: identitySchema,
});

const classificationIssueSchema = z.object({
  id: z.string(),
  severity: z.enum(['warning', 'blocking']),
  code: z.enum([
    'invalid-rule',
    'ambiguous-sidecar',
    'orphan-sidecar',
    'target-conflict',
    'target-not-directory',
    'target-is-symlink',
    'cross-device',
    'unreadable-source',
    'unwritable-target',
    'changed-since-plan',
    'source-is-target',
    'duplicate-target',
  ]),
  path: absolutePathSchema.optional(),
  message: z.string(),
  candidates: z.array(absolutePathSchema).optional(),
});

export const classificationPlanSchema = z.object({
  id: z.string().uuid(),
  root: absolutePathSchema,
  createdAt: z.string().datetime(),
  rules: z.array(classificationRuleSchema),
  sidecarExtensions: extensionListSchema,
  sourceFolders: z.array(absolutePathSchema),
  foldersToCreate: z.array(absolutePathSchema),
  moves: z.array(classificationMoveSchema),
  staying: z.array(absolutePathSchema),
  issues: z.array(classificationIssueSchema),
  summary: z.object({
    mediaMoves: z.number().int().nonnegative(),
    sidecarMoves: z.number().int().nonnegative(),
    staying: z.number().int().nonnegative(),
    foldersToCreate: z.number().int().nonnegative(),
    warnings: z.number().int().nonnegative(),
    blocking: z.number().int().nonnegative(),
  }),
});

export const systemPathSchema = z.object({ path: absolutePathSchema }).strict();

export function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) {
    return result.data;
  }
  throw new Error(
    result.error.issues.map((issue) => `${issue.path.join('.') || '参数'}：${issue.message}`).join('；'),
  );
}

export const timelapseAuditRequestSchema = z.object({
  id: z.string().uuid(), folders: z.array(absolutePathSchema).min(1).max(32).refine(folders => new Set(folders).size === folders.length, '目录不能重复'),
  expectedIntervalSeconds: z.number().min(0.001).max(86400).optional(), checkDuplicates: z.boolean(),
}).strict();
export const timelapseAuditIdSchema = z.string().uuid();
