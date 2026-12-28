import { useEffect, useRef, type ReactNode } from 'react';

export function Dialog({ label, className, close, children }: { label: string; className: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} aria-label={label} className={`popup ${className}`} onClose={close}
      onMouseDown={(e) => { if (e.target === ref.current) close(); }}>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}
