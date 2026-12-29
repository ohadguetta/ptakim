import { FileText, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useT } from '../i18n';
import type { Hit, NoteMeta, NoteStore } from '../store/NoteStore';
import { Dialog } from './Dialog';

interface Props { store: NoteStore; notes: NoteMeta[]; pathOf: (id: string | null) => string; open: (id: string) => void; close: () => void }

export function SearchDialog({ store, notes, pathOf, open, close }: Props) {
  const { t } = useT();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [at, setAt] = useState(0);
  const live = new Map(notes.filter((n) => !n.deletedAt).map((n) => [n.id, n]));

  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      void store.search(query).then((found) => { if (current) { setHits(found); setAt(0); } }, console.error);
    }, query ? 80 : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [query, store]);

  const recent = [...live.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 8);
  const rows = query.trim() ? hits.filter((h) => live.has(h.id)) : recent.map((n) => ({ id: n.id, before: '', hit: '', after: '' }));
  const go = (id: string) => { close(); open(id); };

  return (
    <Dialog label={t('search')} className="search-dialog" close={close}>
      <div className="search-input"><Search />
        <input autoFocus dir={query ? 'auto' : undefined} value={query} placeholder={t('searchPlaceholder')} aria-label={t('search')} onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || !rows.length) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length); }
            if (e.key === 'Enter') { e.preventDefault(); go(rows[Math.min(at, rows.length - 1)].id); }
          }} />
      </div>
      <ul className="results">
        {rows.map((h, i) => {
          const n = live.get(h.id)!;
          return (
            <li key={h.id}><button data-active={i === at || undefined} ref={(el) => { if (i === at) el?.scrollIntoView({ block: 'nearest' }); }} onMouseMove={() => setAt(i)} onClick={() => go(h.id)}>
              <FileText />
              <span className="result">
                <span className="result-title"><span dir="auto">{n.title || t('untitled')}</span><span className="path">{pathOf(n.folderId)}</span></span>
                {(h.before || h.hit) && <span className="snippet" dir="auto">{h.before}{h.hit && <mark>{h.hit}</mark>}{h.after}</span>}
              </span>
            </button></li>
          );
        })}
        {!rows.length && query.trim() && <li className="empty">{t('noResults')}</li>}
      </ul>
      <p className="search-hint">{t('searchHint')}</p>
    </Dialog>
  );
}
