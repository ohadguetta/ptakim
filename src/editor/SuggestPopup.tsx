import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { useT } from '../i18n';
import type { SuggestController } from './suggest';

export function SuggestPopup({ controller }: { controller: SuggestController }) {
  const { t } = useT();
  const s = useSyncExternalStore(controller.subscribe, controller.snapshot);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!s || !el) return;
    const { width, height } = el.getBoundingClientRect();
    const x = s.dir === 'rtl' ? s.rect.right - width : s.rect.left;
    const under = s.rect.bottom + 6;
    const fits = under + height < innerHeight - 8;
    el.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`;
    el.style.top = `${fits ? under : Math.max(8, s.rect.top - height - 6)}px`;
    el.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' });
  }, [s]);
  if (!s) return null;
  return (
    <div ref={ref} className="popup suggest" role="listbox" onMouseDown={(e) => e.preventDefault()}>
      {s.items.map((item, i) => (
        <button key={item.id} role="option" aria-selected={i === s.index} data-active={i === s.index || undefined}
          onMouseMove={() => { if (i !== s.index) controller.set({ ...s, index: i }); }} onClick={() => s.pick(item)}>
          <span className="suggest-icon">{item.icon}</span>
          <span className="suggest-text"><span dir="auto">{item.label}</span>{item.hint && <small>{item.hint}</small>}</span>
        </button>
      ))}
      {!s.items.length && <p className="empty">{t('noResults')}</p>}
    </div>
  );
}
