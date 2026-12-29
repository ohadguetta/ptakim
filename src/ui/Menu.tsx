import { useLayoutEffect, useRef, type ReactNode } from 'react';

export interface MenuItemDef { id?: string; label: string; icon?: ReactNode; danger?: boolean; run: () => void }
export interface MenuState { x: number; y: number; items: MenuItemDef[] }

export function PopupMenu({ menu, close }: { menu: MenuState; close: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const before = document.activeElement as HTMLElement | null;
    const { width, height } = el.getBoundingClientRect();
    const rtl = document.documentElement.dir === 'rtl';
    const x = rtl ? menu.x - width : menu.x;
    el.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(menu.y, innerHeight - height - 8))}px`;
    el.querySelector('button')?.focus();
    return () => { if (!document.activeElement || document.activeElement === document.body) before?.focus?.(); };
  }, [menu]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(); }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...ref.current!.querySelectorAll('button')];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].focus();
  };
  return (
    <div className="menu-backdrop" onMouseDown={close} onContextMenu={(e) => { e.preventDefault(); close(); }}>
      <div ref={ref} className="popup menu" role="menu" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        {menu.items.map((item) => (
          <button key={item.id ?? item.label} role="menuitem" className={item.danger ? 'danger' : ''} onClick={() => { close(); item.run(); }}>
            {item.icon}<span>{item.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Where a menu opened from a button should appear. */
export function below(el: Element): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  return { x: document.documentElement.dir === 'rtl' ? r.right : r.left, y: r.bottom + 4 };
}
