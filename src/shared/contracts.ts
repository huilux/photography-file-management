export type WorkspaceId =
  | 'reconcile'
  | 'browser'
  | 'classify'
  | 'import'
  | 'duplicates'
  | 'settings';

export type AppTheme = 'dark' | 'light';
export type KeyboardMode = 'standard' | 'vim';

export interface PreferencesRecoverySummary {
  required: boolean;
  path?: string;
  reason?: string;
  canReset?: boolean;
}

export interface PreferencesResetResult {
  preferences: AppPreferences;
  backupPath: string;
}

export type MediaKind = 'image' | 'raw' | 'video' | 'sidecar' | 'other';

export type SortDirection = 'asc' | 'desc';
export type BrowserSortField = 'name' | 'captureTime' | 'modifiedTime';
export type ClassificationFileSortField = 'name' | 'capture' | 'modified';

export interface FileIdentity {
  size: number;
  mtimeMs: number;
  ino: number;
  dev: number;
}

export interface FileDescriptor {
  path: string;
  name: string;
  stem: string;
  extension: string;
  size: number;
  mtimeMs: number;
  /** Snapshot time for preview cache invalidation; not part of operation recovery identity. */
  ctimeMs?: number;
  kind: MediaKind;
  identity: FileIdentity;
}

export type ReconcileStatus = 'matched' | 'only-a' | 'only-b' | 'conflict';

export interface ReconcileRequest {
  taskId?: string;
  directoryA: string;
  directoryB: string;
  extensionsA: string[];
  extensionsB: string[];
  sidecarExtensions: string[];
}

export interface ReconcileRow {
  key: string;
  displayStem: string;
  status: ReconcileStatus;
  filesA: FileDescriptor[];
  filesB: FileDescriptor[];
}

export interface ReconcileResult {
  planId: string;
  directoryA: string;
  directoryB: string;
  scannedAt: string;
  rows: ReconcileRow[];
  /** Display-only observations for cleanable subjects. The executable plan stays in main. */
  cleanupCompanions?: Record<string, {
    attached: Array<Pick<FileDescriptor, 'path' | 'size'>>;
    ambiguous: string[];
  }>;
  summary: {
    matched: number;
    onlyA: number;
    onlyB: number;
    conflicts: number;
  };
}

export interface CleanupProgress {
  taskId: string;
  stage: 'checking' | 'comparing' | 'cleaning';
  completed: number;
  total: number;
  currentPath?: string;
  bytesRead?: number;
  totalBytes?: number;
}

export interface ReconcileDeleteRequest {
  taskId?: string;
  planId: string;
  paths: string[];
  mode?: 'trash' | 'permanent';
}

export interface ReconcileDeleteResult {
  reportId?: string;
  reportError?: string;
  stopped?: boolean;
  deletedPaths: string[];
  failures: {
    path: string;
    reason: string;
  }[];
}

export interface DirectoryChoice {
  path: string;
  name: string;
}

export interface DirectoryPlace extends DirectoryChoice {
  kind: 'home' | 'pictures' | 'mounts' | 'filesystem';
}

export interface DirectoryChild {
  path: string;
  name: string;
}

export interface BrowserFile extends FileDescriptor {
  /** Definite owners only; incomplete directory observations leave this empty. */
  sidecars: string[];
  possibleSidecars?: string[];
  sidecarStatus?: 'complete' | 'incomplete';
}

export interface DirectoryListing {
  directory: string;
  parent: string | null;
  directories: DirectoryChild[];
  files: BrowserFile[];
  /** Successfully observed direct sidecars, including orphan and ambiguous files. */
  sidecarCount: number;
  warnings: ScanWarning[];
}

export interface ThumbnailResult {
  dataUrl: string | null;
  width: number | null;
  height: number | null;
  source: 'native' | 'embedded-preview' | 'video-poster' | 'cache' | 'unavailable';
  message?: string;
}

export interface BrowserTrashPlanRequest {
  taskId: string;
  root: string;
  files: Array<{ path: string; identity: FileIdentity; ctimeMs: number }>;
}
export interface BrowserTrashPlan {
  id: string;
  root: string;
  directory: string;
  groups: Array<{ file: FileDescriptor; sidecars: FileDescriptor[] }>;
  retainedSidecars: FileDescriptor[];
  affectsUndo: boolean;
}
export interface BrowserTrashResult {
  removedPaths: string[];
  failures: Array<{ path: string; reason: string }>;
  stopped?: boolean;
  reportId?: string;
  reportError?: string;
  listing?: DirectoryListing;
  refreshError?: string;
}

export interface MetadataField {
  group: string;
  label: string;
  value: string;
}

export interface MediaMetadata {
  path: string;
  summary: MetadataField[];
  fields: MetadataField[];
  source: 'exiftool' | 'exiv2' | 'ffprobe' | 'filesystem';
  warning?: string;
  /** Read-only file properties observed with this metadata, separate from prepared operation identities. */
  fileInfo?: { size: number; mtimeMs: number; ctimeMs: number; identity: FileIdentity };
}

export interface DesktopApplication { id: string; name: string; categories?: string[]; searchNames?: string[] }
export interface OpenWithChoices {
  applications: DesktopApplication[];
  defaultApplicationId: string | null;
}
export interface OpenWithRequest {
  path: string;
  applicationId: string | null;
  remember: boolean;
}

export interface ScanWarning {
  path: string;
  reason: string;
  code?: 'symlink-skipped' | 'special-file-skipped' | 'unreadable';
}

export interface ExtensionCount {
  extension: string;
  count: number;
}

export type ImportIssueSeverity = 'notice' | 'blocking';
export type ImportIssueCode =
  | 'symlink-skipped'
  | 'special-file-skipped'
  | 'unreadable-source'
  | 'invalid-path'
  | 'invalid-selection'
  | 'changed-since-scan'
  | 'changed-since-plan'
  | 'target-conflict'
  | 'unwritable-target'
  | 'insufficient-space'
  | 'verification-failed'
  | 'hardlink-unsupported';

export interface ImportIssue {
  id: string;
  severity: ImportIssueSeverity;
  code: ImportIssueCode;
  message: string;
  path?: string;
}

export interface ImportSourceFile extends FileDescriptor {
  id: string;
  relativePath: string;
  folderRelativePath: string;
}

export interface ImportSourceFolderNode {
  id: string;
  path: string;
  relativePath: string;
  name: string;
  directFileIds: string[];
  totalFileCount: number;
  totalBytes: number;
  extensions: ExtensionCount[];
  children: ImportSourceFolderNode[];
}

export interface ImportScanSourceRequest {
  scanId: string;
  sourceRoot: string;
  includeHidden: boolean;
}

export interface ImportScanStartRequest extends ImportScanSourceRequest {
  destinationRoot: string;
}

export interface ImportScanStarted {
  scanId: string;
  sourceRoot: string;
}

export type ImportScanEvent =
  | {
    type: 'progress';
    scanId: string;
    files: ImportSourceFile[];
    scannedFiles: number;
    scannedBytes: number;
    currentPath?: string;
  }
  | {
    type: 'complete';
    scanId: string;
    sourceRoot: string;
    folders: ImportSourceFolderNode[];
    extensions: ExtensionCount[];
    issues: ImportIssue[];
    summary: { files: number; bytes: number; blocking: number };
  }
  | { type: 'cancelled'; scanId: string }
  | { type: 'failed'; scanId: string; issue: ImportIssue };

export type ImportVerificationMode = 'size' | 'sha256';

export interface PreparationProgress {
  taskId: string;
  stage: 'listing' | 'checking' | 'hashing' | 'finalizing';
  completed: number;
  total: number | null;
  currentPath?: string;
  bytesRead?: number;
  totalBytes?: number;
}

export interface ImportPlanRequest {
  taskId?: string;
  scanId: string;
  destinationRoot: string;
  selectedFileIds: string[];
  verification?: ImportVerificationMode;
}

export interface ImportPlanEntry {
  id: string;
  fileId: string;
  source: string;
  relativePath: string;
  target: string;
  action: 'copy' | 'skip-identical' | 'conflict' | 'blocked';
  identity: FileIdentity;
  targetIdentity?: FileIdentity;
}

export interface ImportPlan {
  id: string;
  scanId: string;
  sourceRoot: string;
  destinationRoot: string;
  createdAt: string;
  verification?: ImportVerificationMode;
  entries: ImportPlanEntry[];
  foldersToCreate: string[];
  issues: ImportIssue[];
  summary: {
    selected: number;
    copy: number;
    skipped: number;
    conflicts: number;
    blocking: number;
    selectedBytes: number;
    copyBytes: number;
    sourceFolders: number;
  };
}

/** Display-only roots for a renderer that reconnects without the original plan. */
export type FileTaskScope = { root: string } | { sourceRoot: string; destinationRoot: string };

export interface ImportProgress {
  scope?: FileTaskScope;
  phase: 'validating' | 'copying' | 'verifying' | 'stopping' | 'complete';
  completedFiles: number;
  totalFiles: number;
  copiedBytes: number;
  totalBytes: number;
  currentRelativePath?: string;
  bytesPerSecond?: number;
  verifiedBytes?: number;
  totalVerificationBytes?: number;
}

export interface ImportExecutionResult {
  status: 'completed' | 'stopped' | 'blocked' | 'failed';
  copied: number;
  skipped: number;
  failed: number;
  issues: ImportIssue[];
  message: string;
  destinationRoot: string;
  verification?: ImportVerificationMode;
  verified?: number;
  currentEntryId?: string;
  reportId?: string;
  reportError?: string;
}

export interface ImportRecoverySummary {
  required: boolean;
  /** Explanation for display, not a recovery instruction. */
  reason?: string;
  sourceRoot?: string;
  destinationRoot?: string;
  completedFiles?: number;
  totalFiles?: number;
  updatedAt?: string;
  needsAttention?: boolean;
  paths?: string[];
}

export interface ImportRecoveryResult {
  status: 'cleared' | 'needs-attention';
  message: string;
  summary: ImportRecoverySummary;
}

export interface DetectExtensionsRequest {
  taskId?: string;
  root: string;
  recursive: boolean;
  includeHidden: boolean;
}

export interface DetectExtensionsResult {
  extensions: ExtensionCount[];
  warnings: ScanWarning[];
}

export interface SourceFolderNode {
  path: string;
  name: string;
  fileCount: number;
  extensions: ExtensionCount[];
  children: SourceFolderNode[];
}

export interface ScanSourceFoldersRequest {
  taskId?: string;
  root: string;
  includeHidden?: boolean;
}

export interface ScanSourceFoldersResult {
  root: string;
  rootExtensions: ExtensionCount[];
  topLevelFolders: SourceFolderNode[];
  warnings: ScanWarning[];
}

export interface DuplicateScanRequest {
  root: string;
  extensions: string[];
  includeHidden: boolean;
  sidecarExtensions?: string[];
}

export interface DuplicateScanStartRequest extends DuplicateScanRequest {
  scanId: string;
}

export interface DuplicateGroup {
  id: string;
  size: number;
  wastedBytes: number;
  files: DuplicateFile[];
}

export type DuplicateSidecar = Pick<FileDescriptor, 'path' | 'name' | 'extension' | 'size' | 'identity'>;

export interface DuplicateFile extends FileDescriptor {
  sidecars: DuplicateSidecar[];
  possibleSidecars: DuplicateSidecar[];
  sidecarCheckIncomplete: boolean;
}

export interface DuplicateScanProgress {
  scanId: string;
  stage: 'listing' | 'fingerprinting' | 'hashing' | 'comparing' | 'finalizing';
  completed: number;
  total: number | null;
  bytesRead?: number;
  totalBytes?: number;
  currentPath?: string;
}

export interface DuplicateScanResult {
  root: string;
  scannedAt: string;
  groups: DuplicateGroup[];
  warnings: ScanWarning[];
  scannedFiles: number;
}

export interface DuplicateTrashRequest {
  taskId?: string;
  scanId: string;
  paths: string[];
}

export interface DuplicateTrashResult {
  reportId?: string;
  reportError?: string;
  stopped?: boolean;
  trashedPaths: string[];
  trashedSidecarPaths: string[];
  failures: ScanWarning[];
  result: DuplicateScanResult;
}

export interface ClassificationRule {
  id: string;
  folderName: string;
  extensions: string[];
}

export type ClassificationPurpose = 'ordinary' | 'proxy' | 'timelapse' | 'skip';

export interface ClassificationAssignment {
  path: string;
  scope: 'folder' | 'directory' | 'file';
  purpose: ClassificationPurpose;
  timeLapseGroupId?: string;
}

export interface TimeLapseGroup {
  id: string;
  name: string;
  layout: 'preserve' | 'flat';
  splitFormats?: boolean;
  sequenceNaming?: boolean;
  sourceOrder?: string[];
}

export interface ProxyFolderRule {
  id: string;
  pattern: string;
  match: 'equals' | 'contains' | 'glob';
  caseSensitive: boolean;
}

export interface ClassificationPurposeConfig {
  proxyTarget: string;
  timeLapseTarget: string;
  proxyRules: ProxyFolderRule[];
}

export interface ClassificationExclusion {
  path: string;
  extensions: string[];
}

export interface ClassificationPlanRequest {
  taskId?: string;
  includeRootFiles?: boolean;
  exclusions?: ClassificationExclusion[];
  root: string;
  rules: ClassificationRule[];
  sidecarExtensions: string[];
  sidecarResolutions?: Record<string, string | null>;
  sourceFolders?: string[];
  keepEmptySourceFolders?: boolean;
  assignments?: ClassificationAssignment[];
  timeLapseGroups?: TimeLapseGroup[];
  purposeConfig?: ClassificationPurposeConfig;
}

export interface ClassificationMove {
  id: string;
  source: string;
  target: string;
  targetFolder: string;
  kind: 'media' | 'sidecar';
  groupId: string;
  follows?: string;
  purpose?: ClassificationPurpose;
  timeLapseGroupId?: string;
  purposeLabel?: string;
  purposeReason?: string;
  identity: FileIdentity;
}

export interface ClassificationIssue {
  id: string;
  severity: 'warning' | 'blocking';
  code:
    | 'invalid-rule'
    | 'ambiguous-sidecar'
    | 'orphan-sidecar'
    | 'target-conflict'
    | 'target-not-directory'
    | 'target-is-symlink'
    | 'cross-device'
    | 'unreadable-source'
    | 'unwritable-target'
    | 'changed-since-plan'
    | 'source-is-target'
    | 'source-cleanup-failed'
    | 'duplicate-target';
  path?: string;
  message: string;
  candidates?: string[];
}

export interface ClassificationPlan {
  includeRootFiles?: boolean;
  exclusions?: ClassificationExclusion[];
  id: string;
  root: string;
  createdAt: string;
  rules: ClassificationRule[];
  sidecarExtensions: string[];
  sourceFolders: string[];
  cleanupSourceFolders?: string[];
  keepEmptySourceFolders?: boolean;
  foldersToCreate: string[];
  moves: ClassificationMove[];
  staying: string[];
  issues: ClassificationIssue[];
  summary: {
    mediaMoves: number;
    sidecarMoves: number;
    staying: number;
    foldersToCreate: number;
    warnings: number;
    blocking: number;
  };
}

export interface ClassificationProgress {
  scope?: FileTaskScope;
  operation: 'classify' | 'rollback' | 'undo';
  phase: 'validating' | 'moving' | 'rolling-back' | 'finalizing' | 'complete';
  completed: number;
  total: number;
  source?: string;
  target?: string;
}

export interface ClassificationExecutionResult {
  status: 'completed' | 'rolled-back' | 'blocked' | 'failed';
  moved: number;
  issues: ClassificationIssue[];
  message: string;
  reportId?: string;
  reportError?: string;
}

export interface FileTaskSnapshot {
  id: string;
  kind: 'import' | 'classification' | 'undo' | 'import-recovery' | 'classification-recovery';
  running: boolean;
  stopRequested: boolean;
  progress?: ImportProgress | ClassificationProgress | RecoveryProgress;
  outcome?: { message: string; failed: boolean; interrupted?: boolean; reportId?: string; reportError?: string };
}

export interface RecoveryProgress {
  operation: 'recovery';
  scope?: FileTaskScope;
  phase: 'checking' | 'restoring' | 'cleaning' | 'finalizing';
  completed: number;
  total: number | null;
  currentPath?: string;
}

export type TaskFileStatus = 'copied' | 'skipped' | 'moved' | 'unchanged' | 'rolled-back' | 'failed' | 'stopped' | 'not-started' | 'needs-attention' | 'trashed' | 'deleted';
export interface TaskReportFile {
  source: string;
  target?: string;
  status: TaskFileStatus;
  role?: 'subject' | 'sidecar';
  size?: number;
  verification?: 'size' | 'sha256' | 'existing-identical';
}
export interface TaskReport {
  version: 1;
  id: string;
  kind: 'import' | 'classification' | 'reconcile-cleanup' | 'duplicate-cleanup' | 'browser-cleanup';
  deletionMode?: 'trash' | 'permanent';
  status: ImportExecutionResult['status'] | ClassificationExecutionResult['status'];
  startedAt: string;
  finishedAt: string;
  sourceRoot: string;
  destinationRoot: string;
  verification?: ImportVerificationMode;
  message: string;
  issues: Array<{ message: string; path?: string }>;
  files: TaskReportFile[];
}
export type TaskReportSummary = Omit<TaskReport, 'version' | 'files' | 'issues'> & {
  fileCount: number;
};
export interface TaskReportList { reports: TaskReportSummary[]; warnings: string[] }

export interface UndoSummary {
  available: boolean;
  completedAt?: string;
  root?: string;
  moveCount?: number;
}

export interface RecoverySummary {
  required: boolean;
  needsAttention?: boolean;
  reason?: string;
  paths?: string[];
  phase?: 'moving' | 'rolling-back' | 'committed';
  root?: string;
  operation?: 'classify' | 'undo';
  completedMoves?: number;
  totalMoves?: number;
  updatedAt?: string;
}

export interface AppPreferences {
  classification?: {
    excludedExtensions?: string[];
    purposeConfig?: ClassificationPurposeConfig;
    defaultRules: ClassificationRule[];
    keepEmptySourceFolders: boolean;
    fileSortField?: ClassificationFileSortField;
    fileSortDirection?: SortDirection;
    timeLapseLayout?: TimeLapseGroup['layout'];
  };
  lastWorkspace: WorkspaceId;
  theme: AppTheme;
  keyboardMode: KeyboardMode;
  reconcile: {
    extensionsA: string[];
    extensionsB: string[];
    directoryA?: string;
    directoryB?: string;
    defaultApplications?: Record<string, string>;
  };
  browser: {
    root?: string;
    currentDirectory?: string;
    sortField: BrowserSortField;
    sortDirection: SortDirection;
  };
  duplicates: {
    root?: string;
    extensions: string[];
    includeHidden: boolean;
  };
  importer: {
    sourceRoot?: string;
    destinationParent?: string;
    includeHidden: boolean;
  };
  sidecarExtensions: string[];
}

export interface PreferencesPatch {
  classification?: Partial<NonNullable<AppPreferences['classification']>>;
  lastWorkspace?: WorkspaceId;
  theme?: AppTheme;
  keyboardMode?: KeyboardMode;
  reconcile?: Partial<AppPreferences['reconcile']>;
  browser?: Partial<AppPreferences['browser']>;
  duplicates?: Partial<AppPreferences['duplicates']>;
  importer?: Partial<AppPreferences['importer']>;
  sidecarExtensions?: string[];
}

export interface VideoPlaybackRequest {
  path: string;
  identity: FileIdentity;
  ctimeMs?: number;
}

export interface ThumbnailCacheSummary {
  bytes: number;
  files: number;
  limitBytes: number;
}

export interface MediaToolDiagnostic {
  name: 'exiv2' | 'ffmpeg' | 'ffprobe';
  path: string;
  status: 'available' | 'missing' | 'error';
  version?: string;
  message?: string;
}

export interface EnvironmentDiagnostics {
  checkedAt: string;
  tools: MediaToolDiagnostic[];
}

export interface PhotographyApi {
  getFileTask(id?: string): Promise<FileTaskSnapshot | null>;
  stopFileTask(id: string): Promise<void>;
  onWindowUnloadBlocked(listener: () => void): () => void;
  getPreferences(): Promise<AppPreferences>;
  getPreferencesRecoverySummary(): Promise<PreferencesRecoverySummary>;
  resetCorruptedPreferences(): Promise<PreferencesResetResult>;
  updatePreferences(patch: PreferencesPatch): Promise<AppPreferences>;
  chooseDirectory(title: string, defaultPath?: string): Promise<DirectoryChoice | null>;
  getDirectoryPlaces(): Promise<DirectoryPlace[]>;
  reconcile(request: ReconcileRequest): Promise<ReconcileResult>;
  invalidateReconcile(): Promise<void>;
  cancelCleanup(taskId: string): Promise<void>;
  onCleanupProgress(listener: (progress: CleanupProgress) => void): () => void;
  reconcileDelete(request: ReconcileDeleteRequest): Promise<ReconcileDeleteResult>;
  listDirectory(directory: string, sidecarExtensions: string[], requestId?: string): Promise<DirectoryListing>;
  prepareBrowserTrash(request: BrowserTrashPlanRequest): Promise<BrowserTrashPlan>;
  executeBrowserTrash(request: { taskId: string; planId: string }): Promise<BrowserTrashResult>;
  invalidateBrowserTrash(): Promise<void>;
  cancelThumbnail(requestId: string): Promise<void>;
  getThumbnail(path: string, size?: number, regenerate?: boolean, requestId?: string): Promise<ThumbnailResult>;
  getThumbnailCacheSummary(): Promise<ThumbnailCacheSummary>;
  clearThumbnailCache(): Promise<ThumbnailCacheSummary>;
  getEnvironmentDiagnostics(): Promise<EnvironmentDiagnostics>;
  listTaskReports(): Promise<TaskReportList>;
  getTaskReport(id: string): Promise<TaskReport>;
  exportTaskReport(id: string): Promise<string | null>;
  getMetadata(path: string, requestId?: string, refresh?: boolean): Promise<MediaMetadata>;
  cancelMetadata(requestId: string): Promise<void>;
  auditTimelapse(request: TimelapseAuditRequest): Promise<TimelapseAuditReport>;
  cancelTimelapseAudit(id: string): Promise<void>;
  onTimelapseAuditProgress(listener: (progress: TimelapseAuditProgress) => void): () => void;
  openOriginal(request: VideoPlaybackRequest): Promise<string>;
  releaseOriginal(url: string): Promise<void>;
  openVideo(request: VideoPlaybackRequest): Promise<string>;
  releaseVideo(url: string): Promise<void>;
  cancelPreparation(taskId: string): Promise<void>;
  onPreparationProgress(listener: (progress: PreparationProgress) => void): () => void;
  detectExtensions(request: DetectExtensionsRequest): Promise<DetectExtensionsResult>;
  scanSourceFolders(request: ScanSourceFoldersRequest): Promise<ScanSourceFoldersResult>;
  scanDuplicates(request: DuplicateScanStartRequest): Promise<DuplicateScanResult>;
  cancelDuplicateScan(scanId: string): Promise<void>;
  onDuplicateScanProgress(listener: (progress: DuplicateScanProgress) => void): () => void;
  trashDuplicates(request: DuplicateTrashRequest): Promise<DuplicateTrashResult>;
  startImportScan(request: ImportScanStartRequest): Promise<ImportScanStarted>;
  cancelImportScan(scanId: string): Promise<void>;
  invalidateImportPlan(): Promise<void>;
  createImportPlan(request: ImportPlanRequest): Promise<ImportPlan>;
  executeImport(planId: string): Promise<ImportExecutionResult>;
  stopImport(): Promise<void>;
  getImportRecoverySummary(): Promise<ImportRecoverySummary>;
  recoverImport(): Promise<ImportRecoveryResult>;
  discardImportRecovery(): Promise<void>;
  createClassificationPlan(
    request: ClassificationPlanRequest,
  ): Promise<ClassificationPlan>;
  executeClassification(planId: string): Promise<ClassificationExecutionResult>;
  stopClassification(): Promise<void>;
  getUndoSummary(): Promise<UndoSummary>;
  undoLastClassification(): Promise<ClassificationExecutionResult>;
  discardUndo(): Promise<void>;
  getRecoverySummary(): Promise<RecoverySummary>;
  rollbackRecovery(): Promise<ClassificationExecutionResult>;
  discardRecovery(): Promise<void>;
  openPath(path: string): Promise<string>;
  listOpenApplications(path: string): Promise<OpenWithChoices>;
  openWith(request: OpenWithRequest): Promise<void>;
  showInFolder(path: string): Promise<void>;
  copyPath(path: string): Promise<void>;
  onImportScanEvent(listener: (event: ImportScanEvent) => void): () => void;
  onImportProgress(listener: (progress: ImportProgress) => void): () => void;
  onClassificationProgress(listener: (progress: ClassificationProgress) => void): () => void;
}

export type TimelapseIssueCode = 'number-gap' | 'number-reset' | 'rollover' | 'time-order' | 'interval' | 'exposure' | 'white-balance' | 'missing-time' | 'metadata' | 'companion-mismatch' | 'duplicate-content' | 'unreadable' | 'empty-folder' | 'time-precision';
export interface TimelapseIssue { code: TimelapseIssueCode; severity: 'info' | 'warning'; message: string; paths: string[] }
export interface TimelapseAuditRequest { id: string; folders: string[]; expectedIntervalSeconds?: number; checkDuplicates: boolean }
export interface TimelapseAuditProgress { id: string; phase: 'scan' | 'metadata' | 'hash' | 'verify'; completed: number; total: number }
export interface TimelapseAuditReport {
  id: string; folders: string[]; files: FileDescriptor[]; frames: number; captureTimes: number; exposureFrames: number; metadataFailures: number;
  expectedIntervalSeconds: number | null; intervalSource: 'manual' | 'estimated' | 'unavailable'; duplicatesChecked: boolean; duplicateCandidates: number;
  issues: TimelapseIssue[]; issueCounts: Partial<Record<TimelapseIssueCode, number>>; omittedIssues: number; completedAt: string;
}
