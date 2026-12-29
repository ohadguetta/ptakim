import { Copy, LockKeyhole, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import { isIOS } from '../platform';
import type { NoteStore } from '../store/NoteStore';
import { Dialog } from './Dialog';

const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Asks for Touch ID or the Mac password at once, and offers the recovery code if that does not work. */
export function UnlockDialog({ store, done }: { store: NoteStore; done: (opened: boolean) => void }) {
  const { t } = useT();
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const started = useRef(false);
  const closed = useRef(false);
  const finish = (opened: boolean) => { if (!closed.current) { closed.current = true; done(opened); } };
  const attempt = async (open: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await open();
      // Closed while the system prompt was still up: leave things locked.
      if (closed.current) await store.vaultLock(); else finish(true);
    } catch (e) {
      const why = text(e);
      if (why !== 'cancelled') setError(why === 'wrong-code' ? t('wrongCode') : why);
    }
    setBusy(false);
  };
  const ask = () => attempt(() => store.vaultUnlock(t('unlockReason')));
  useEffect(() => { if (!started.current) { started.current = true; void ask(); } }, []);
  return (
    <Dialog label={t('secureFolder')} className="vault" close={() => finish(false)}>
      <header><LockKeyhole /><h2>{t('unlockTitle')}</h2><button className="icon" aria-label={t('close')} onClick={() => finish(false)}><X /></button></header>
      {code === null ? (
        <>
          <p>{t(isIOS ? 'unlockTextPhone' : 'unlockText')}</p>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="buttons">
            <button className="primary" disabled={busy} onClick={() => void ask()}>{t('unlock')}</button>
            <button className="secondary" disabled={busy} onClick={() => { setError(''); setCode(''); }}>{t('useCode')}</button>
          </div>
        </>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void attempt(() => store.vaultUnlockWithCode(code)); }}>
          <label>{t('recoveryCode')}<input autoFocus dir="ltr" className="code" autoComplete="off" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="buttons">
            <button className="primary" disabled={busy || !code.trim()}>{t('unlock')}</button>
            <button type="button" className="secondary" onClick={() => { setError(''); setCode(null); }}>{t('back')}</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

/** Shows a new recovery code. `confirm` runs once the user says it is kept. */
export function CodeDialog({ code, action, confirm, close }: { code: string; action: string; confirm: () => void; close: () => void }) {
  const { t } = useT();
  const [kept, setKept] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <Dialog label={t('recoveryCode')} className="vault" close={close}>
      <header><LockKeyhole /><h2>{t('recoveryCode')}</h2><button className="icon" aria-label={t('close')} onClick={close}><X /></button></header>
      <p>{t(isIOS ? 'codeTextPhone' : 'codeText')}</p>
      <div className="code" dir="ltr">{code}</div>
      <button className="secondary" onClick={() => void navigator.clipboard.writeText(code).then(() => setCopied(true), console.error)}><Copy />{t(copied ? 'copied' : 'copy')}</button>
      <label className="check"><input type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} />{t('codeKept')}</label>
      <div className="buttons">
        <button className="primary" disabled={!kept} onClick={confirm}>{action}</button>
        <button className="secondary" onClick={close}>{t('cancel')}</button>
      </div>
    </Dialog>
  );
}
