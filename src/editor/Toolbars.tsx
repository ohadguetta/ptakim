import type { Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { useEditorState } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import { Bold, ChevronDown, Code, Ellipsis, FileText, Image, ImageUpscale, Italic, Link, List, ListOrdered, ListTodo, Minus, PilcrowLeft, PilcrowRight, Plus, Redo2, RemoveFormatting, SquareCode, Strikethrough, Subscript, Superscript, Table, TextAlignCenter, TextAlignEnd, TextAlignJustify, TextAlignStart, TextQuote, Trash2, Underline, Undo2, UnfoldVertical } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useT, type Key } from '../i18n';
import { useExit } from '../ui/motion';
import { usePhone } from '../ui/phone';
import { SPACINGS } from './spacing';

const OPTIONS = { placement: 'top', offset: 8 } as const;
const COLORS = ['gray', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'purple'] as const;
const SIZES = [12, 14, 16, 18, 20, 24, 30, 36];
const FONTS: [Key, string | null][] = [['fontDefault', null], ['fontSerif', "'New York', 'Times New Roman', David, serif"], ['fontMono', "'Source Code Pro', 'Heebo Variable', monospace"]];
const ALIGNMENTS: [Key, string, ReactNode][] = [
  ['alignRight', 'right', <TextAlignEnd />], ['alignCenter', 'center', <TextAlignCenter />], ['alignLeft', 'left', <TextAlignStart />], ['alignJustify', 'justify', <TextAlignJustify />],
];

/** Keeps the text selected while toolbar buttons are pressed. */
const keepSelection = (e: React.MouseEvent) => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault(); };

function Button({ label, active, onClick, children, text }: { label: string; active?: boolean; onClick: () => void; children: ReactNode; text?: boolean }) {
  return <button className={text ? 'text' : ''} aria-label={label} title={label} aria-pressed={active} onClick={onClick}>{children}</button>;
}

/** A toolbar button that opens a small panel below it. Only one is open at a time. */
function Panel({ id, label, icon, open, setOpen, children }: { id: string; label: string; icon: ReactNode; open: string | null; setOpen: (id: string | null) => void; children: ReactNode }) {
  const shown = open === id;
  return (
    <div className="tool">
      <button aria-label={label} title={label} aria-expanded={shown} onClick={() => setOpen(shown ? null : id)}>{icon}<ChevronDown className="caret" /></button>
      {shown && <PanelBody>{children}</PanelBody>}
    </div>
  );
}

function PanelBody({ children }: { children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  useExit(panel, 'popup');
  useEffect(() => {
    const el = panel.current!;
    // Stay inside the window: shift sideways, or open upwards near the bottom.
    const r = el.getBoundingClientRect();
    const shift = r.left < 8 ? 8 - r.left : r.right > innerWidth - 8 ? innerWidth - 8 - r.right : 0;
    if (shift) el.style.transform = `translateX(${shift}px)`;
    if (r.bottom > innerHeight - 8) { el.style.top = 'auto'; el.style.bottom = 'calc(100% + 8px)'; }
  }, []);
  return <div ref={panel} className="popup">{children}</div>;
}

function AlignButtons({ editor, value, justify }: { editor: Editor; value: string | null; justify?: boolean }) {
  const { t } = useT();
  return ALIGNMENTS.filter(([, a]) => justify || a !== 'justify').map(([key, align, icon]) => (
    <Button key={align} label={t(key)} active={value === align} onClick={() => {
      const chain = editor.chain().focus();
      (value === align ? chain.unsetTextAlign() : chain.setTextAlign(align)).run();
    }}>{icon}</Button>
  ));
}

const alignOf = (e: Editor): string | null => ALIGNMENTS.find(([, a]) => e.isActive({ textAlign: a }))?.[1] ?? null;

/** What the toolbars show about the text at the cursor or in the selection. */
function textState(e: Editor) {
  const { $from, from, to } = e.state.selection;
  const style = e.getAttributes('textStyle');
  return {
    bold: e.isActive('bold'), italic: e.isActive('italic'), underline: e.isActive('underline'), strike: e.isActive('strike'), code: e.isActive('code'),
    sub: e.isActive('subscript'), sup: e.isActive('superscript'), link: e.isActive('link'),
    dir: ($from.depth ? $from.node(1).attrs.dir : null) as string | null, align: alignOf(e), side: ((e.view.domAtPos(from).node.parentElement?.closest('[data-side]') as HTMLElement | null)?.dataset.side === 'ltr' ? 'left' : 'right'), level: (e.getAttributes('heading').level ?? 0) as number,
    color: (style.color ?? null) as string | null, fill: (style.backgroundColor ?? null) as string | null, size: (style.fontSize ?? null) as string | null, font: (style.fontFamily ?? null) as string | null,
    range: `${from}-${to}`,
  };
}
type TextState = ReturnType<typeof textState>;
interface Panels { open: string | null; setOpen: (id: string | null) => void }
interface PartProps { editor: Editor; s: TextState; panel: Panels }

const same = (a: string | null, b: string | null) => (a ?? '').replace(/["']/g, '') === (b ?? '').replace(/["']/g, '');

function StylePanel({ editor, s, panel }: PartProps) {
  const { t } = useT();
  const run = () => editor.chain().focus();
  return (
    <Panel id="style" label={t('textStyle')} icon={<span>Aa</span>} {...panel}>
      <h3>{t('blockStyle')}</h3>
      <div className="options">
        <Button text label={t('text')} active={!s.level} onClick={() => run().setParagraph().run()}>{t('text')}</Button>
        {([1, 2, 3] as const).map((level) => <Button key={level} text label={t(`h${level}`)} active={s.level === level} onClick={() => run().setHeading({ level }).run()}><bdi>H{level}</bdi></Button>)}
      </div>
      <h3>{t('fontSize')}</h3>
      <div className="options">
        {SIZES.map((n) => {
          const active = s.size === `${n}px` || (!s.size && !s.level && n === 16);
          return <Button key={n} text label={`${t('fontSize')} ${n}`} active={active} onClick={() => (n === 16 && !s.level ? run().unsetFontSize() : run().setFontSize(`${n}px`)).run()}>{n}</Button>;
        })}
      </div>
      <h3>{t('font')}</h3>
      <div className="options">
        {FONTS.map(([key, family]) => (
          <Button key={key} text label={t(key)} active={same(s.font, family)} onClick={() => (family ? run().setFontFamily(family) : run().unsetFontFamily()).run()}>
            <span style={{ fontFamily: family ?? undefined }}>{t(key)}</span>
          </Button>
        ))}
      </div>
    </Panel>
  );
}

function ColorPanel({ editor, s, panel }: PartProps) {
  const { t } = useT();
  const run = () => editor.chain().focus();
  return (
    <Panel id="color" label={t('colors')} icon={<span className="color-icon" style={{ color: s.color ?? undefined, background: s.fill ?? undefined, borderColor: s.color ?? undefined }}>A</span>} {...panel}>
      <h3>{t('textColor')}</h3>
      <div className="swatches">
        <Button label={t('noColor')} active={!s.color} onClick={() => run().unsetColor().run()}>A</Button>
        {COLORS.map((c) => <Button key={c} label={t(c)} active={s.color === `var(--ink-${c})`} onClick={() => run().setColor(`var(--ink-${c})`).run()}><span style={{ color: `var(--ink-${c})` }}>A</span></Button>)}
      </div>
      <h3>{t('highlight')}</h3>
      <div className="swatches fills">
        <Button label={t('noColor')} active={!s.fill} onClick={() => run().unsetBackgroundColor().run()}>–</Button>
        {COLORS.map((c) => (
          <button key={c} aria-label={t(c)} title={t(c)} aria-pressed={s.fill === `var(--fill-${c})`} style={{ background: `var(--fill-${c})` }} onClick={() => run().setBackgroundColor(`var(--fill-${c})`).run()} />
        ))}
      </div>
    </Panel>
  );
}

function AlignPanel({ editor, s, panel }: PartProps) {
  const { t } = useT();
  return (
    <Panel id="align" label={t('align')} icon={ALIGNMENTS.find(([, a]) => a === (s.align ?? s.side))?.[2]} {...panel}>
      <div className="toolbar-row"><AlignButtons editor={editor} value={s.align} justify /></div>
    </Panel>
  );
}

function MorePanel({ editor, s, panel }: PartProps) {
  const { t } = useT();
  const run = () => editor.chain().focus();
  return (
    <Panel id="more" label={t('moreText')} icon={<Ellipsis />} {...panel}>
      <div className="list">
        <Button label={t('superscript')} active={s.sup} onClick={() => run().unsetSubscript().toggleSuperscript().run()}><Superscript />{t('superscript')}</Button>
        <Button label={t('subscript')} active={s.sub} onClick={() => run().unsetSuperscript().toggleSubscript().run()}><Subscript />{t('subscript')}</Button>
        <Button label={t('inlineCode')} active={s.code} onClick={() => run().toggleCode().run()}><Code />{t('inlineCode')}</Button>
        <Button label={t('dirRtl')} active={s.dir === 'rtl'} onClick={() => run().setBlockDirection('rtl').run()}><PilcrowLeft />{t('dirRtl')}</Button>
        <Button label={t('dirLtr')} active={s.dir === 'ltr'} onClick={() => run().setBlockDirection('ltr').run()}><PilcrowRight />{t('dirLtr')}</Button>
        <Button label={t('clearFormat')} onClick={() => run().unsetAllMarks().unsetTextAlign().setSpacing(null).run()}><RemoveFormatting />{t('clearFormat')}</Button>
      </div>
    </Panel>
  );
}

function MarkButtons({ editor, s }: { editor: Editor; s: TextState }) {
  const { t } = useT();
  const run = () => editor.chain().focus();
  return (
    <>
      <Button label={t('bold')} active={s.bold} onClick={() => run().toggleBold().run()}><Bold /></Button>
      <Button label={t('italic')} active={s.italic} onClick={() => run().toggleItalic().run()}><Italic /></Button>
      <Button label={t('underline')} active={s.underline} onClick={() => run().toggleUnderline().run()}><Underline /></Button>
      <Button label={t('strike')} active={s.strike} onClick={() => run().toggleStrike().run()}><Strikethrough /></Button>
    </>
  );
}

/** Links the selected text, or the link at the cursor. With neither, the address itself is added. */
function applyLink(editor: Editor, text: string) {
  const url = text.trim();
  const chain = editor.chain().focus().extendMarkRange('link');
  if (!url) return void chain.unsetLink().run();
  const href = /^[a-z][a-z\d+.-]*:/i.test(url) ? url : /^[^\s/]+@[^\s/]+$/.test(url) ? `mailto:${url}` : `https://${url}`;
  if (editor.state.selection.empty && !editor.isActive('link')) chain.insertContent({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href } }] }).run();
  else chain.setLink({ href }).run();
}

export function TextToolbar({ editor }: { editor: Editor }) {
  const { t } = useT();
  const [link, setLink] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const s = useEditorState({ editor, selector: ({ editor: e }) => textState(e) });
  useEffect(() => { setOpen(null); setLink(null); }, [s.range]);
  const parts = { editor, s, panel: { open, setOpen } };

  return (
    <BubbleMenu editor={editor} pluginKey="textToolbar" options={{ ...OPTIONS, onHide: () => { setLink(null); setOpen(null); } }}
      shouldShow={({ state, editor: e }) => e.isEditable && !state.selection.empty && !(state.selection instanceof NodeSelection) && !(state.selection instanceof CellSelection) && !e.isActive('codeBlock') && !!state.doc.textBetween(state.selection.from, state.selection.to).trim()}>
      <div className="popup toolbar" onMouseDown={keepSelection}>
        {link === null ? (
          <>
            <StylePanel {...parts} />
            <span className="separator" />
            <MarkButtons editor={editor} s={s} />
            <ColorPanel {...parts} />
            <AlignPanel {...parts} />
            <Button label={t('link')} active={s.link} onClick={() => setLink(editor.getAttributes('link').href ?? '')}><Link /></Button>
            <MorePanel {...parts} />
          </>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); applyLink(editor, link); setLink(null); }}>
            <input dir="ltr" autoFocus value={link} placeholder={t('linkPlaceholder')} aria-label={t('link')} onChange={(e) => setLink(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') { setLink(null); editor.commands.focus(); } }} />
            <button type="submit" className="text">{t('apply')}</button>
          </form>
        )}
      </div>
    </BubbleMenu>
  );
}

/** The bar below the note. It works at the cursor too, without selecting text first. */
export function FormatBar({ editor, pickImage }: { editor: Editor; pickImage: () => void }) {
  const { t } = useT();
  const phone = usePhone();
  const [open, setOpen] = useState<string | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const s = useEditorState({ editor, selector: ({ editor: e }) => ({
    ...textState(e), undo: e.can().undo(), redo: e.can().redo(), table: e.isActive('table'),
    bullet: e.isActive('bulletList'), ordered: e.isActive('orderedList'), task: e.isActive('taskList'), quote: e.isActive('blockquote'),
    spacing: (e.getAttributes('heading').spacing ?? e.getAttributes('paragraph').spacing ?? null) as string | null,
  }) });
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!(e instanceof KeyboardEvent ? e.key !== 'Escape' : bar.current?.contains(e.target as Node))) setOpen(null); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', away);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', away); };
  }, [open]);
  const run = () => editor.chain().focus();
  const parts = { editor, s, panel: { open, setOpen } };
  /** Runs an insert command and closes its panel. */
  const pick = (command: () => void) => () => { setOpen(null); command(); };

  return (
    <div ref={bar} className="toolbar format-bar" role="toolbar" aria-label={t('formatBar')} onMouseDown={keepSelection}>
      <button aria-label={t('undo')} title={t('undo')} disabled={!s.undo} onClick={() => run().undo().run()}><Undo2 /></button>
      <button aria-label={t('redo')} title={t('redo')} disabled={!s.redo} onClick={() => run().redo().run()}><Redo2 /></button>
      <span className="separator" />
      <StylePanel {...parts} />
      <MarkButtons editor={editor} s={s} />
      <ColorPanel {...parts} />
      <MorePanel {...parts} />
      <span className="separator" />
      <AlignPanel {...parts} />
      <Panel id="spacing" label={t('lineSpacing')} icon={<UnfoldVertical />} {...parts.panel}>
        <h3>{t('lineSpacing')}</h3>
        <div className="options spacing">
          <Button text label={t('fontDefault')} active={!s.spacing} onClick={() => run().setSpacing(null).run()}>{t('fontDefault')}</Button>
          {SPACINGS.map((n) => <Button key={n} text label={`${t('lineSpacing')} ${n}`} active={s.spacing === n} onClick={() => run().setSpacing(n).run()}>{n}</Button>)}
        </div>
      </Panel>
      <Panel id="lists" label={t('lists')} icon={<List />} {...parts.panel}>
        <div className="list">
          <Button label={t('bulletList')} active={s.bullet} onClick={pick(() => run().toggleBulletList().run())}><List />{t('bulletList')}</Button>
          <Button label={t('orderedList')} active={s.ordered} onClick={pick(() => run().toggleOrderedList().run())}><ListOrdered />{t('orderedList')}</Button>
          <Button label={t('taskList')} active={s.task} onClick={pick(() => run().toggleTaskList().run())}><ListTodo />{t('taskList')}</Button>
          <Button label={t('quote')} active={s.quote} onClick={pick(() => run().toggleBlockquote().run())}><TextQuote />{t('quote')}</Button>
        </div>
      </Panel>
      {phone && (
        <Panel id="link" label={t('link')} icon={<Link />} {...parts.panel}>
          <form className="link-form" onSubmit={(e) => { e.preventDefault(); setOpen(null); applyLink(editor, String(new FormData(e.currentTarget).get('url'))); }}>
            <input name="url" dir="ltr" inputMode="url" autoCapitalize="none" autoCorrect="off" autoFocus defaultValue={editor.getAttributes('link').href ?? ''} placeholder={t('linkPlaceholder')} aria-label={t('link')} />
            <button type="submit" className="text">{t('apply')}</button>
          </form>
        </Panel>
      )}
      <span className="separator" />
      <Panel id="insert" label={t('insert')} icon={<Plus />} {...parts.panel}>
        <div className="list">
          <Button label={t('image')} onClick={pick(pickImage)}><Image />{t('image')}</Button>
          {!s.table && <Button label={t('table')} onClick={pick(() => run().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run())}><Table />{t('table')}</Button>}
          <Button label={t('noteLink')} onClick={pick(() => run().insertContent('[[').run())}><FileText />{t('noteLink')}</Button>
          <Button label={t('code')} onClick={pick(() => run().setCodeBlock().run())}><SquareCode />{t('code')}</Button>
          <Button label={t('divider')} onClick={pick(() => run().setHorizontalRule().run())}><Minus />{t('divider')}</Button>
        </div>
      </Panel>
    </div>
  );
}

/** What can be done with a table at the cursor. */
function TableTools({ editor }: { editor: Editor }) {
  const { t } = useT();
  const align = useEditorState({ editor, selector: ({ editor: e }) => alignOf(e) });
  const run = () => editor.chain().focus();
  return (
    <>
      <AlignButtons editor={editor} value={align} />
      <span className="separator" />
      <Button text label={t('addRow')} onClick={() => run().addRowAfter().run()}><Plus />{t('addRow')}</Button>
      <Button text label={t('addColumn')} onClick={() => run().addColumnAfter().run()}><Plus />{t('addColumn')}</Button>
      <span className="separator" />
      <Button text label={t('deleteRow')} onClick={() => run().deleteRow().run()}>{t('deleteRow')}</Button>
      <Button text label={t('deleteColumn')} onClick={() => run().deleteColumn().run()}>{t('deleteColumn')}</Button>
      <Button label={t('deleteTable')} onClick={() => run().deleteTable().run()}><Trash2 /></Button>
    </>
  );
}

/** On a phone the table tools sit above the formatting bar, where they cover nothing. */
export function TableBar({ editor }: { editor: Editor }) {
  const { t } = useT();
  const shown = useEditorState({ editor, selector: ({ editor: e }) => e.isActive('table') });
  return shown ? <div className="toolbar format-bar" role="toolbar" aria-label={t('table')} onMouseDown={keepSelection}><TableTools editor={editor} /></div> : null;
}

export function TableToolbar({ editor }: { editor: Editor }) {
  return (
    <BubbleMenu editor={editor} pluginKey="tableToolbar" options={OPTIONS}
      getReferencedVirtualElement={() => {
        const { node } = editor.view.domAtPos(editor.state.selection.from);
        const table = (node instanceof Element ? node : node.parentElement)?.closest('table');
        return table ? { getBoundingClientRect: () => table.getBoundingClientRect() } : null;
      }}
      shouldShow={({ state, editor: e }) => e.isEditable && e.isActive('table') && (state.selection.empty || state.selection instanceof CellSelection)}>
      <div className="popup toolbar" onMouseDown={keepSelection}><TableTools editor={editor} /></div>
    </BubbleMenu>
  );
}

export function ImageToolbar({ editor }: { editor: Editor }) {
  const { t } = useT();
  const s = useEditorState({ editor, selector: ({ editor: e }) => ({ align: alignOf(e), sized: !!e.getAttributes('image').width }) });
  return (
    <BubbleMenu editor={editor} pluginKey="imageToolbar" options={OPTIONS}
      shouldShow={({ state, editor: e }) => e.isEditable && e.isFocused && state.selection instanceof NodeSelection && state.selection.node.type.name === 'image'}>
      <div className="popup toolbar" onMouseDown={keepSelection}>
        <AlignButtons editor={editor} value={s.align} />
        {s.sized && <><span className="separator" /><Button text label={t('originalSize')} onClick={() => editor.chain().updateAttributes('image', { width: null }).run()}><ImageUpscale />{t('originalSize')}</Button></>}
        <span className="separator" />
        <Button label={t('delete')} onClick={() => editor.chain().focus().deleteSelection().run()}><Trash2 /></Button>
      </div>
    </BubbleMenu>
  );
}
