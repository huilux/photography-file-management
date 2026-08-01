export type WorkspaceId =
  | 'reconcile'
  | 'browser'
  | 'classify'
  | 'duplicates'
  | 'settings';

export type MediaKind = 'image' | 'raw' | 'video' | 'sidecar' | 'other';

export type SortDirection = 'asc' | 'desc';
export type BrowserSortField = 'name' | 'captureTime' | 'modifiedTime';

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
  kind: MediaKind;
  identity: FileIdentity;
}

export type ReconcileStatus = 'matched' | 'only-a' | 'only-b' | 'conflict';

export interface ReconcileRequest {
  directoryA: string;
  directoryB: string;
  extensionsA: string[];
  extensionsB: string[];
}

export interface ReconcileRow {
  key: string;
  displayStem: string;
  status: ReconcileStatus;
  filesA: FileDescriptor[];
  filesB: FileDescriptor[];
}

export interface ReconcileResult {
  directoryA: string;
  directoryB: string;
  scannedAt: string;
  rows: ReconcileRow[];
  summary: {
    matched: number;
    onlyA: number;
    onlyB: number;
    conflicts: number;
  };
}

export interface DirectoryChoice {
  path: string;
  name: string;
}

export interface DirectoryChild {
  path: string;
  name: string;
}

export interface BrowserFile extends FileDescriptor {
  sidecars: string[];
}

export interface DirectoryListing {
  directory: string;
  parent: string | null;
  directories: DirectoryChild[];
  files: BrowserFile[];
  warnings: ScanWarning[];
}

export interface ThumbnailResult {
  dataUrl: string | null;
  width: number | null;
  height: number | null;
  source: 'native' | 'embedded-preview' | 'video-poster' | 'cache' | 'unavailable';
  message?: string;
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
  source: 'exiftool' | 'ffprobe' | 'filesystem';
  warning?: string;
}

export interface ScanWarning {
  path: string;
  reason: string;
}

export interface ExtensionCount {
  extension: string;
  count: number;
}

export interface DetectExtensionsRequest {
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
}

export interface DuplicateGroup {
  id: string;
  size: number;
  wastedBytes: number;
  files: FileDescriptor[];
}

export interface DuplicateScanResult {
  root: string;
  scannedAt: string;
  groups: DuplicateGroup[];
  warnings: ScanWarning[];
  scannedFiles: number;
}

export interface ClassificationRule {
  id: string;
  folderName: string;
  extensions: string[];
}

export interface ClassificationPlanRequest {
  root: string;
  rules: ClassificationRule[];
  sidecarExtensions: string[];
  sidecarResolutions?: Record<string, string | null>;
  sourceFolders?: string[];
}

export interface ClassificationMove {
  id: string;
  source: string;
  target: string;
  targetFolder: string;
  kind: 'media' | 'sidecar';
  groupId: string;
  follows?: string;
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
    | 'duplicate-target';
  path?: string;
  message: string;
  candidates?: string[];
}

export interface ClassificationPlan {
  id: string;
  root: string;
  createdAt: string;
  rules: ClassificationRule[];
  sidecarExtensions: string[];
  sourceFolders: string[];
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
  operation: 'classify' | 'rollback' | 'undo';
  phase: 'validating' | 'moving' | 'rolling-back' | 'complete';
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
}

export interface UndoSummary {
  available: boolean;
  completedAt?: string;
  root?: string;
  moveCount?: number;
}

export interface RecoverySummary {
  required: boolean;
  root?: string;
  operation?: 'classify' | 'undo';
  completedMoves?: number;
  totalMoves?: number;
  updatedAt?: string;
}

export interface AppPreferences {
  lastWorkspace: WorkspaceId;
  reconcile: {
    extensionsA: string[];
    extensionsB: string[];
    directoryA?: string;
    directoryB?: string;
  };
  browser: {
    root?: string;
    sortField: BrowserSortField;
    sortDirection: SortDirection;
  };
  duplicates: {
    root?: string;
    extensions: string[];
    includeHidden: boolean;
  };
  sidecarExtensions: string[];
}

export interface PreferencesPatch {
  lastWorkspace?: WorkspaceId;
  reconcile?: Partial<AppPreferences['reconcile']>;
  browser?: Partial<AppPreferences['browser']>;
  duplicates?: Partial<AppPreferences['duplicates']>;
  sidecarExtensions?: string[];
}

export interface PhotographyApi {
  getPreferences(): Promise<AppPreferences>;
  updatePreferences(patch: PreferencesPatch): Promise<AppPreferences>;
  chooseDirectory(title: string, defaultPath?: string): Promise<DirectoryChoice | null>;
  reconcile(request: ReconcileRequest): Promise<ReconcileResult>;
  listDirectory(directory: string, sidecarExtensions: string[]): Promise<DirectoryListing>;
  getThumbnail(path: string, size?: number): Promise<ThumbnailResult>;
  getMetadata(path: string): Promise<MediaMetadata>;
  detectExtensions(request: DetectExtensionsRequest): Promise<DetectExtensionsResult>;
  scanSourceFolders(request: ScanSourceFoldersRequest): Promise<ScanSourceFoldersResult>;
  scanDuplicates(request: DuplicateScanRequest): Promise<DuplicateScanResult>;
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
  showInFolder(path: string): Promise<void>;
  copyPath(path: string): Promise<void>;
  onClassificationProgress(listener: (progress: ClassificationProgress) => void): () => void;
}
