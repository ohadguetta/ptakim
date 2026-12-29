import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { EASE, moves } from './motion';

/** A list that opens and closes by growing and shrinking. */
export function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);
  const [shown, setShown] = useState(open);
  const was = useRef(open);
  if (open && !shown) setShown(true);
  useLayoutEffect(() => {
    if (was.current === open) return;
    was.current = open;
    const el = ref.current;
    if (!el || !moves()) { setShown(open); return; }
    const shut = { height: '0px', opacity: 0 };
    const full = { height: `${el.scrollHeight}px`, opacity: 1 };
    const run = el.animate(open ? [shut, full] : [full, shut], { duration: 320, easing: EASE, fill: open ? 'none' : 'forwards' });
    run.onfinish = () => setShown(open);
    return () => { run.onfinish = null; run.cancel(); };
  }, [open]);
  return shown || open ? <ul ref={ref} className="fold" inert={!open}>{children}</ul> : null;
}
