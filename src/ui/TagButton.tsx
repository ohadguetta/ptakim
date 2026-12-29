import { Plus, Tag, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import { useExit } from './motion';

interface Props { tags: string[]; all: string[]; editable: boolean; change: (tags: string[]) => void; open: (tag: string) => void }

/** A small button in the top bar that opens the note's tags. */
export function TagButton(p: Props) {
  const { t } = useT();
  const [shown, setShown] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!shown) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setShown(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [shown]);
  if (!p.editable && !p.tags.length) return null;
  return (
    <div ref={box} className="tag-button" onKeyDown={(e) => { if (e.key === 'Escape') setShown(false); }}>
      <button className="icon" aria-label={t('tags')} title={t('tags')} aria-expanded={shown} onClick={() => setShown(!shown)}><Tag />{p.tags.length > 0 && <span>{p.tags.length}</span>}</button>
      {shown && <TagPopup {...p} />}
    </div>
  );
}

function TagPopup(p: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useExit(ref, 'popup');
  return <div ref={ref} className="popup tag-popup"><TagRow {...p} /></div>;
}

function TagRow({ tags, all, editable, change, open }: Props) {
  const { t } = useT();
  const [adding, setAdding] = useState(!tags.length);
  const add = (value: string) => {
    const tag = value.trim().replace(/^#+/, '').trim();
    if (tag && !tags.includes(tag)) change([...tags, tag]);
  };
  return (
    <div className="chips tag-row">
      {tags.map((tag) => (
        <span key={tag} className="chip"><button onClick={() => open(tag)}><bdi>#{tag}</bdi></button>
          {editable && <button className="remove" aria-label={`${t('removeTag')} ${tag}`} onClick={() => change(tags.filter((x) => x !== tag))}><X /></button>}
        </span>
      ))}
      {editable && (adding ? (
        <>
          <input autoFocus dir="auto" className="chip-input" list="all-tags" aria-label={t('addTag')}
            onBlur={(e) => { add(e.target.value); setAdding(false); }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(e.currentTarget.value); e.currentTarget.value = ''; }
              if (e.key === 'Escape') { e.currentTarget.value = ''; setAdding(false); }
            }} />
          <datalist id="all-tags">{all.filter((x) => !tags.includes(x)).map((x) => <option key={x} value={x} />)}</datalist>
        </>
      ) : <button className="chip dashed" onClick={() => setAdding(true)}><Plus />{t('addTag')}</button>)}
    </div>
  );
}
