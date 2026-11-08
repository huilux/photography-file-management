export type FileOperationOwner = 'classification' | 'import' | 'reconcile' | 'duplicates' | 'browser' | 'report';

interface RecoveryGuards {
  classification(): Promise<void>;
  importer(): Promise<void>;
}

export class FileOperationLock {
  private owner: FileOperationOwner | null = null;

  constructor(private readonly recoveryGuards?: RecoveryGuards) {}

  get currentOwner(): FileOperationOwner | null {
    return this.owner;
  }

  async assertWritesAllowed(recovery?: 'classification' | 'import'): Promise<void> {
    if (!this.owner || recovery && this.owner !== recovery) throw new Error('需要先取得对应的文件操作锁');
    // Check persistent recovery only after acquiring the lock. Classification
    // recovery has priority because it can restore an import's source paths.
    if (recovery !== 'classification') await this.recoveryGuards?.classification();
    if (!recovery) await this.recoveryGuards?.importer();
  }

  acquire(owner: FileOperationOwner): (() => void) | null {
    if (this.owner) {
      return null;
    }
    this.owner = owner;
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      if (this.owner === owner) {
        this.owner = null;
      }
    };
  }
}
