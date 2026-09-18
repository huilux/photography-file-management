export type FileOperationOwner = 'classification' | 'import' | 'reconcile' | 'duplicates';

export class FileOperationLock {
  private owner: FileOperationOwner | null = null;

  get currentOwner(): FileOperationOwner | null {
    return this.owner;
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
