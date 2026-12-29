import { useEffect, useRef, type ReactNode, type TouchEvent } from 'react';
import { useExit } from './motion';
import { usePhone } from './phone';

export function Dialog({ label, className, close, children }: { label: string; className: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const phone = usePhone();
  // Search needs the room above the keyboard. Everything else is a sheet that comes up from the bottom of a phone.
  const sheet = phone && className !== 'search-dialog';
  useEffect(() => { ref.current?.showModal(); }, []);
  useExit(ref, 'sheet');

  /** A sheet can be pulled down by its top. */
  const pull = useRef<{ y: number; at: number; by: number } | null>(null);
  const start = (e: TouchEvent) => {
    const top = (e.target as Element).closest('.grabber, header');
    pull.current = sheet && top && e.touches.length === 1 ? { y: e.touches[0].clientY, at: e.timeStamp, by: 0 } : null;
  };
  const drag = (e: TouchEvent) => {
    if (!pull.current) return;
    pull.current.by = Math.max(0, e.touches[0].clientY - pull.current.y);
    ref.current!.style.transition = 'none';
    ref.current!.style.translate = `0 ${pull.current.by}px`;
  };
  const release = (e: TouchEvent) => {
    const p = pull.current;
    pull.current = null;
    if (!p?.by) return;
    if (e.type === 'touchend' && (p.by > 120 || (p.by > 30 && p.by / (e.timeStamp - p.at) > .5))) return close();
    ref.current!.style.transition = '';
    ref.current!.style.translate = '';
  };

  return (
    <dialog ref={ref} aria-label={label} className={`popup ${className}`} data-sheet={sheet || undefined} onClose={close}
      onMouseDown={(e) => { if (e.target === ref.current) close(); }} onTouchStart={start} onTouchMove={drag} onTouchEnd={release} onTouchCancel={release}>
      {sheet && <div className="grabber" />}
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}
