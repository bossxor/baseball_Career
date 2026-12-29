import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../errors.js';
import { backupIntentKey, canActivateRestore, requiresManagedRestore, restoreIntentKey } from '../backup-model.js';
import type { BackupIntents, BackupMeta, BackupSave, PrivateFilesApi, RestorePreview, RestoreReceipt } from '../backup-model.js';
import { Button, ScreenFrame } from '../ui.js';

type View = { save: BackupSave; backups: readonly BackupMeta[] };
type Selection = { backup: BackupMeta; preview: RestorePreview };
type Operation = 'load' | 'backup' | 'preview' | 'restore' | 'open';
const moment = (date: string) => new Date(date).toLocaleString('ko-KR');
const size = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024
  ? `${Math.round(bytes / 1024).toLocaleString('ko-KR')} KiB`
  : `${(bytes / 1024 / 1024).toLocaleString('ko-KR', { maximumFractionDigits: 2 })} MiB`;
const wrap = { overflowWrap: 'anywhere' } as const;

export function backupErrorMessage(error: unknown, op: Operation): string {
  const code = error instanceof ApiError ? error.code : null;
  if (code === 'RATE_LIMITED' || code === 'BACKUP_RATE_LIMITED') return '요청 제한에 도달했습니다. 잠시 후 같은 요청을 다시 확인하세요.';
  if (code === 'SAVE_SLOT_REQUIRED') return '새 저장 슬롯이 부족합니다. 원본 게임은 삭제하거나 변경하지 않았습니다.';
  if (code === 'FORBIDDEN' || code === 'SAVE_NOT_FOUND' || code === 'FILE_NOT_FOUND') return '해당 저장이나 백업에 접근할 수 없습니다. 저장 목록을 다시 확인하세요.';
  if (code === 'BACKUP_INTEGRITY_ERROR' || code === 'INVALID_BACKUP_RESPONSE') return '백업 정보를 검증하지 못했습니다. 이 파일은 복원할 수 없습니다.';
  if (code === 'UNSUPPORTED_BACKUP_VERSION') return '지원하지 않는 백업 버전입니다. 원본은 변경되지 않았습니다.';
  if (code === 'BACKUP_REQUIRES_SERVER_RESTORE' || code === 'FILE_TOO_LARGE') {
    if (op === 'backup') return '현재 게임이 10 MiB 백업 한도를 초과해 새 게임 백업을 만들지 못했습니다. 원본 게임과 기존 백업은 유지됩니다. 관리형 대용량 백업 절차는 운영자에게 문의하세요.';
    return '대용량 백업은 현재 화면에서 내려받거나 복원할 수 없습니다. 기존 백업은 보존되며 관리형 복원 절차가 필요합니다. 운영자에게 문의하세요.';
  }
  if (code === 'BACKUP_INTENT_LIMIT') return '확인되지 않은 백업 또는 복원 요청이 너무 많습니다. 기존 요청의 결과를 먼저 확인하세요.';
  if (code === 'PAYLOAD_TOO_LARGE') return '요청 크기 한도를 초과했습니다. 기존 게임은 변경되지 않았습니다.';
  if (op === 'load') return '백업 목록을 불러오지 못했습니다. 저장이 없는 상태로 판단하지 않습니다.';
  if (op === 'preview') return '복원 미리보기를 확인하지 못했습니다. 복원하지 않았습니다.';
  if (op === 'open') return '복원된 게임을 확인하지 못했습니다. 다시 열어 보세요.';
  return '작업 결과를 확인하지 못했습니다. 같은 버튼으로 다시 확인하세요.';
}

/** Advisory only: the newest returned backup is evidence about that older file, not live save size. */
export function BackupSizeWarning({ backups }: { backups: readonly Pick<BackupMeta, 'byteSize' | 'createdAt'>[] }) {
  // The server's newest-first order breaks timestamp ties; no request or size estimate is needed.
  const latest = backups.reduce<Pick<BackupMeta, 'byteSize' | 'createdAt'> | undefined>((newest, backup) =>
    !newest || Date.parse(backup.createdAt) > Date.parse(newest.createdAt) ? backup : newest, undefined);
  return latest && latest.byteSize >= 5 * 1024 * 1024 ? <p className="notice-card" role="status">최근 백업 파일이 5 MiB 이상입니다. 현재 게임 데이터 크기는 다를 수 있으니 일반 백업 한도인 10 MiB를 참고하세요.</p> : null;
}

/** Selected-save S20. No overwrite, delete, upload, or unsafely inferred success. */
export function Backup({ saveId, routeHash, files, intents, blocked, onBack, onOpen }: {
  saveId: string; routeHash: string; files: PrivateFilesApi; intents: BackupIntents; blocked: boolean;
  onBack: (mode?: BackupSave['mode']) => void; onOpen: (save: BackupSave) => void;
}) {
  const [view, setView] = useState<View | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [receipt, setReceipt] = useState<RestoreReceipt | null>(null);
  const [operation, setOperation] = useState<Operation | null>('load');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [managedOverrides, setManagedOverrides] = useState<ReadonlySet<string>>(() => new Set());
  const generation = useRef(0), working = useRef(true);
  const confirmation = useRef<HTMLElement>(null);
  const restored = useRef<HTMLElement>(null);
  const owns = (epoch: number) => epoch === generation.current && location.hash === routeHash;

  async function load(epoch: number): Promise<void> {
    try {
      const [save, backups] = await Promise.all([files.save(saveId), files.backups(saveId)]);
      if (!owns(epoch)) return;
      setView({ save, backups });
    } catch (err) {
      if (!owns(epoch)) return;
      setView(null); setError(backupErrorMessage(err, 'load'));
    }
  }
  useEffect(() => {
    const epoch = ++generation.current;
    working.current = true;
    setOperation('load');
    setView(null);
    setError('');
    // A game command started before entering S20 may still be writing.
    // Wait for its settlement instead of showing a pre-command revision.
    if (blocked) return () => { generation.current++; };
    void (async () => {
      try { await load(epoch); }
      finally { if (owns(epoch)) { working.current = false; setOperation(null); } }
    })();
    return () => { generation.current++; };
    // App keys this screen by save id; files is stable for the authenticated session.
  }, [saveId, routeHash, files, blocked]);
  useEffect(() => { if (selection) confirmation.current?.focus(); }, [selection]);
  useEffect(() => { if (receipt) restored.current?.focus(); }, [receipt]);

  const backupKey = backupIntentKey(saveId);
  const uncertainBackup = !!intents.peek(backupKey);
  const managed = (item: BackupMeta) => requiresManagedRestore(item) || managedOverrides.has(item.fileId);
  const uncertainRestore = view?.backups.find(item => !managed(item) && !!intents.peek(restoreIntentKey(saveId, item)));
  const markManaged = (item: BackupMeta, epoch: number) => {
    if (owns(epoch)) { setManagedOverrides(previous => new Set([...previous, item.fileId])); setSelection(null); }
  };
  const busy = operation !== null;
  const run = (op: Operation, work: (epoch: number) => Promise<void>) => {
    if (working.current || blocked) return;
    working.current = true;
    const epoch = generation.current;
    setOperation(op); setError('');
    if (op === 'backup' || op === 'restore') setNotice('');
    void (async () => {
      try { await work(epoch); }
      catch (err) { if (owns(epoch)) setError(backupErrorMessage(err, op)); }
      finally { if (owns(epoch)) { working.current = false; setOperation(null); } }
    })();
  };

  const refresh = () => run('load', async epoch => { setSelection(null); await load(epoch); });
  const createBackup = () => run('backup', async epoch => {
    const requestId = intents.of(backupKey);
    let backup: BackupMeta;
    try { backup = await intents.execute(backupKey, requestId, () => files.createBackup(saveId, requestId)); }
    catch (err) {
      // The endpoint checks any existing request id before rejecting a too-large new backup.
      // A definitive size rejection did not create a new file; do not lock other backups to a retry.
      if (owns(epoch) && err instanceof ApiError && err.code === 'FILE_TOO_LARGE') intents.done(backupKey, requestId);
      throw err;
    }
    // A retired route may confirm server success, but cannot acknowledge it on
    // behalf of the current screen; keep its ID for that screen's safe replay.
    if (!owns(epoch)) return;
    intents.done(backupKey, requestId);
    setSelection(null);
    setNotice(managed(backup)
      ? `보존된 대용량 백업을 확인했습니다: ${backup.fileName}. 현재 화면에서는 복원할 수 없습니다.`
      : `게임 백업이 준비되었습니다: ${backup.fileName}`);
    await load(epoch);
  });
  const preview = (backup: BackupMeta) => {
    if (managed(backup)) return;
    run('preview', async epoch => {
      setSelection(null); setNotice('');
      try {
        const result = await files.previewRestore(backup.fileId);
        if (result.backupId !== backup.fileId || result.contentHash !== backup.contentHash || result.sourceSaveId !== saveId) throw new ApiError('BACKUP_INTEGRITY_ERROR');
        if (result.blockingReasons.includes('BACKUP_REQUIRES_SERVER_RESTORE')) throw new ApiError('BACKUP_REQUIRES_SERVER_RESTORE');
        if (owns(epoch)) setSelection({ backup, preview: result });
      } catch (err) {
        if (err instanceof ApiError && err.code === 'BACKUP_REQUIRES_SERVER_RESTORE') markManaged(backup, epoch);
        throw err;
      }
    });
  };
  const activate = () => {
    if (!selection || !view || managed(selection.backup)) return;
    const key = restoreIntentKey(saveId, selection.backup);
    if (!canActivateRestore(saveId, selection.backup, selection.preview, !!intents.peek(key))) return;
    run('restore', async epoch => {
      const requestId = intents.of(key);
      let result: RestoreReceipt;
      try {
        // Deterministic display name on retries; source remains entirely unchanged.
        result = await intents.execute(key, requestId, () => files.activateRestore(selection.preview, requestId, `${view.save.title} 복원본`));
      } catch (err) {
        // M7 checks the existing request before the slot cap. 422 SLOT_REQUIRED conclusively
        // means this intent hasn't activated; force a fresh preview, never delete a save.
        if (err instanceof ApiError && err.code === 'BACKUP_REQUIRES_SERVER_RESTORE') markManaged(selection.backup, epoch);
        if (owns(epoch) && err instanceof ApiError && err.code === 'SAVE_SLOT_REQUIRED') {
          intents.done(key, requestId);
          setSelection(null);
        }
        throw err;
      }
      if (!owns(epoch)) return;
      intents.done(key, requestId);
      setSelection(null); setReceipt(result); setNotice('새 저장 슬롯에 복원했습니다. 원본 게임과 백업은 그대로 유지됩니다.');
    });
  };
  const openRestored = () => {
    if (!receipt) return;
    run('open', async epoch => {
      const save = await files.save(receipt.targetSaveId);
      if (owns(epoch)) onOpen(save);
    });
  };
  const frameState = operation === 'load' && !view ? 'loading' : busy ? 'saving' : !view ? 'error' : 'ready';
  const retryRestore = selection ? !!intents.peek(restoreIntentKey(saveId, selection.backup)) : false;
  const allowed = selection ? !managed(selection.backup) && canActivateRestore(saveId, selection.backup, selection.preview, retryRestore) : false;
  return <ScreenFrame id="S20" state={frameState} onBack={() => onBack(view?.save.mode)}>
    {blocked ? <p className="notice-card" role="status">이 게임의 이전 진행 요청을 처리 중입니다. 완료되면 최신 저장 상태와 백업 목록을 확인합니다.</p> : null}
    {error ? <p className="banner banner-error" role="alert">{error}</p> : null}
    {notice ? <p className="notice-card" role="status" style={wrap}>{notice}</p> : null}
    {receipt ? <section className="panel" aria-label="복원 완료" tabIndex={-1} ref={restored}><h2>새 저장 슬롯</h2><p>원본 게임을 덮어쓰지 않았습니다.</p><Button primary disabled={busy || blocked} onClick={openRestored}>복원한 세이브 열기</Button></section> : null}
    {view ? <>
      <section className="panel" aria-label="선택한 게임">
        <h2 style={wrap}>{view.save.title}</h2>
        <dl className="records"><div><dt>저장 버전</dt><dd>{view.save.revision}</dd></div><div><dt>마지막 저장</dt><dd>{moment(view.save.updatedAt)}</dd></div></dl>
        <p>게임 진행은 서버에 저장됩니다. 게임 백업은 별도의 복원용 파일입니다.</p>
        <p className="muted">일반 게임 백업 한도: 파일당 10 MiB, 계정당 시간당 10회. 최근 백업 20개를 표시합니다. 기존 대용량 백업은 보존하되 관리형 복원이 필요합니다.</p>
        <BackupSizeWarning backups={view.backups} />
        <div className="actions"><Button primary disabled={busy || blocked || !!uncertainRestore || !!receipt} onClick={createBackup}>{uncertainBackup ? '백업 결과 다시 확인' : '게임 백업 만들기'}</Button><Button disabled={busy || blocked} onClick={refresh}>백업 목록 다시 확인</Button></div>
      </section>
      <section className="panel" aria-label="게임 백업 목록">
        <h2>게임 백업</h2>
        {view.backups.length === 0 ? <p className="empty">준비된 게임 백업이 없습니다.</p> : <ul className="save-list">
          {view.backups.map((backup, index) => {
            const requiresServer = managed(backup);
            return <li key={backup.fileId} style={wrap}>
              <strong id={`backup-name-${index}`}>{backup.fileName}</strong><p className="muted">{requiresServer ? '대용량 백업 · 보존 중' : '준비 완료'} · {moment(backup.createdAt)} · {size(backup.byteSize)}{backup.expiresAt ? ` · 만료 ${moment(backup.expiresAt)}` : ''}</p>
              {requiresServer ? <p id={`managed-backup-${index}`}>관리형 복원이 필요합니다. 이 화면에서는 복원하거나 내려받을 수 없으며 기존 백업은 보존됩니다. 운영자에게 문의하세요.</p> : null}
              <Button disabled={requiresServer || busy || blocked || uncertainBackup || !!receipt || (!!uncertainRestore && uncertainRestore.fileId !== backup.fileId)} describedBy={`backup-name-${index}${requiresServer ? ` managed-backup-${index}` : ''}`} onClick={() => preview(backup)}>복원 미리보기 {index + 1}</Button>
            </li>;
          })}
        </ul>}
      </section>
      {selection ? <section className="panel" aria-label="복원 확인" tabIndex={-1} ref={confirmation}>
        <h2>새 저장 슬롯 복원 확인</h2><p style={wrap}>{selection.backup.fileName}</p>
        <dl className="records"><div><dt>원본 저장 버전</dt><dd>{selection.preview.sourceRevision ?? '확인 불가'}</dd></div><div><dt>백업 형식 버전</dt><dd>{selection.preview.schemaVersion}</dd></div><div><dt>백업 해시</dt><dd style={wrap}>{selection.preview.contentHash}</dd></div><div><dt>새 저장 슬롯</dt><dd>{selection.preview.targetSlotAvailable ? '사용 가능' : '부족 또는 사용 불가'}</dd></div></dl>
        <p>서버에서 백업 미리보기를 검증했습니다. 복원은 새 저장 슬롯 하나를 사용하며, 기존 게임을 삭제하거나 덮어쓰지 않습니다.</p>
        {!allowed ? <p role="alert" className="banner banner-error">{selection.preview.blockingReasons.includes('SAVE_SLOT_REQUIRED') ? '사용 가능한 저장 슬롯이 부족합니다.' : '이 백업은 현재 복원할 수 없습니다.'}</p> : null}
        {retryRestore ? <p role="status">이전 복원 요청의 결과를 같은 요청으로 다시 확인합니다.</p> : null}
        <div className="actions"><Button primary disabled={busy || blocked || !allowed} onClick={activate}>{retryRestore ? '복원 결과 다시 확인' : '새 저장 슬롯에 복원'}</Button><Button disabled={busy || retryRestore} onClick={() => setSelection(null)}>취소</Button></div>
      </section> : null}
    </> : operation !== 'load' ? <section className="panel" aria-label="백업 목록 오류"><Button primary disabled={busy || blocked} onClick={refresh}>백업 목록 다시 확인</Button></section> : null}
  </ScreenFrame>;
}
