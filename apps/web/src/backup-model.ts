import { ApiError } from './errors.js';

/** Current M7 API contract: server-owned READY files, preview and restore into a NEW save. */
export type BackupSave = {
  saveId: string; mode: 'CAREER' | 'CLUB'; title: string; revision: string; updatedAt: string;
};
export const MAX_INLINE_BACKUP_BYTES = 10 * 1024 * 1024;

export type BackupMeta = {
  fileId: string; saveId: string; kind: 'BACKUP'; status: 'READY';
  fileName: string; contentHash: string; byteSize: number; createdAt: string; expiresAt: string | null;
  /** Optional for older servers; byteSize is always checked independently. */
  restorePolicy?: 'INLINE_V1' | 'SERVER_RESTORE_REQUIRED';
};
/** Legacy READY files can exceed today's inline limit. They remain listed, but are never opened here. */
export function requiresManagedRestore(backup: BackupMeta): boolean {
  return backup.restorePolicy === 'SERVER_RESTORE_REQUIRED' || backup.byteSize > MAX_INLINE_BACKUP_BYTES;
}

export type RestorePreview = {
  backupId: string; contentHash: string; sourceSaveId: string; sourceRevision: string | null;
  supportedVersions: readonly number[]; schemaVersion: number; targetSlotAvailable: boolean;
  blockingReasons: readonly string[];
};
export type RestoreReceipt = { restoreRequestId: string; status: 'ACTIVATED'; targetSaveId: string; sourceBackupId: string };
export interface PrivateFilesApi {
  save(saveId: string): Promise<BackupSave>;
  backups(saveId: string): Promise<readonly BackupMeta[]>;
  createBackup(saveId: string, requestId: string): Promise<BackupMeta>;
  previewRestore(backupId: string): Promise<RestorePreview>;
  activateRestore(preview: RestorePreview, restoreRequestId: string, displayName: string): Promise<RestoreReceipt>;
}

export const restoreIntentKey = (saveId: string, backup: BackupMeta): string => JSON.stringify(['restore-backup', saveId, backup.fileId, backup.contentHash]);
export const backupIntentKey = (saveId: string): string => JSON.stringify(['make-backup', saveId]);
export type BackupIntents = {
  of(key: string): string;
  peek(key: string): string | undefined;
  execute<T>(key: string, id: string, work: () => Promise<T>): Promise<T>;
  done(key: string, expected: string): void;
};

/** One registry per authenticated App/API. Ten active saves, each with up to 20 listed
 * backups; allow some additional unresolved history, but never evict an uncertain ID.
 * A full registry rejects new intents rather than risk creating a duplicate operation. */
export const MAX_BACKUP_INTENTS = 256;
export function createBackupIntents(newId: () => string = () => crypto.randomUUID()): BackupIntents {
  const entries = new Map<string, { id: string; pending?: Promise<unknown> }>();
  return {
    of(key) {
      let entry = entries.get(key);
      if (!entry) {
        if (entries.size >= MAX_BACKUP_INTENTS) throw new ApiError('BACKUP_INTENT_LIMIT');
        entry = { id: newId() };
        entries.set(key, entry);
      }
      return entry.id;
    },
    peek: key => entries.get(key)?.id,
    execute<T>(key: string, id: string, work: () => Promise<T>): Promise<T> {
      const entry = entries.get(key);
      if (!entry || entry.id !== id) return Promise.reject(new ApiError('BACKUP_INTENT_MISMATCH'));
      // A remounted screen can join the original in-flight operation. After settlement
      // it can replay the same ID until a currently owned screen acknowledges it.
      if (entry.pending) return entry.pending as Promise<T>;
      const pending = Promise.resolve().then(work).finally(() => {
        if (entry.pending === pending) delete entry.pending;
      });
      entry.pending = pending;
      return pending;
    },
    done(key, expected) {
      const entry = entries.get(key);
      if (entry?.id === expected && !entry.pending) entries.delete(key);
    },
  };
}

/** Only an exact owner-scoped preview of the selected immutable artifact may be confirmed. */
export function canActivateRestore(saveId: string, backup: BackupMeta, preview: RestorePreview, retry: boolean): boolean {
  if (requiresManagedRestore(backup) || preview.backupId !== backup.fileId || preview.contentHash !== backup.contentHash || preview.sourceSaveId !== saveId ||
    !preview.supportedVersions.includes(preview.schemaVersion)) return false;
  if (preview.targetSlotAvailable && preview.blockingReasons.length === 0) return true;
  // A lost activation response may have filled the last slot. The same request id can be
  // safely replayed: the server checks the existing activation before its slot limit.
  return retry && !preview.targetSlotAvailable && preview.blockingReasons.length === 1 && preview.blockingReasons[0] === 'SAVE_SLOT_REQUIRED';
}
