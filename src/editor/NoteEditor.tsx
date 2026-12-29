import type { Editor, JSONContent } from '@tiptap/core';
import DragHandle from '@tiptap/extension-drag-handle-react';
import { Placeholder } from '@tiptap/extensions';
import type { Node } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import { EditorContent, useEditor } from '@tiptap/react';
import { FileText, GripVertical, Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n';
import { openUrl } from '../platform';
import { isTouch, usePhone } from '../ui/phone';
import type { NoteBody } from '../store/NoteStore';
import { cleanPastedHtml, looksLikeMarkdown, toBody, withTrailingLine } from './document';
import { applyMarkdown, documentExtensions, fromMarkdown, toMarkdown } from './extensions';
import type { NoteLinkOptions } from './noteLink';
import { slashItems } from './slashItems';
import { SuggestController, suggestExtension, type SuggestItem } from './suggest';
import { SuggestPopup } from './SuggestPopup';
import { FormatBar, ImageToolbar, TableBar, TableToolbar, TextToolbar } from './Toolbars';

export interface NoteEditorProps {
  noteId: string;
  title: string;
  doc: JSONContent;
  editable: boolean;
  source: boolean;
  focusTitle: boolean;
  links: NoteLinkOptions;
  imageUrl: (name: string) => string;
  saveImage: (file: Blob) => Promise<string | null>;
  /** Notes whose title contains the query. */
  findNotes: (query: string) => { id: string; title: string; path: string }[];
  createLinked: (title: string) => string;
  onChange: (title: string, body: () => NoteBody) => void;
  onEditor: (editor: Editor | null) => void;
  /** Where the formatting bar is shown, below the scrolling note. */
  bar: HTMLElement | null;
}

export function NoteEditor(p: NoteEditorProps) {
  const { t, lang } = useT();
  const phone = usePhone();
  const props = useRef(p);
  props.current = p;
  const title = useRef(p.title);
  const titleEl = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const controller = useMemo(() => new SuggestController(), []);
  const [titleText, setTitleText] = useState(p.title);

  const insertImages = async (editor: Editor, files: File[], at?: number) => {
    for (const file of files) {
      const name = await props.current.saveImage(file);
      if (!name || editor.isDestroyed) continue;
      const image = { type: 'image', attrs: { src: `image://${name}`, alt: file.name === 'image.png' ? '' : file.name.replace(/\.\w+$/, '') } };
      if (at !== undefined) editor.chain().focus().insertContentAt(Math.min(at, editor.state.doc.content.size), image).run();
      else editor.chain().focus().insertContent(image).run();
      // Continue on the line after the image: typing while it is selected would replace it.
      const { selection } = editor.state;
      if (selection instanceof NodeSelection) {
        const after = selection.to;
        const chain = editor.chain();
        if (!editor.state.doc.nodeAt(after)?.isTextblock) chain.insertContentAt(after, { type: 'paragraph' });
        chain.setTextSelection(after + 1).run();
      }
    }
  };
  const imagesIn = (data: DataTransfer | null) => [...(data?.files ?? [])].filter((f) => f.type.startsWith('image/'));

  const editorRef = useRef<Editor | null>(null);
  const changed = (editor: Editor) => {
    const { doc } = editor.state;
    const name = title.current;
    props.current.onChange(name, () => toBody(name, doc.toJSON()));
  };

  const editor = useEditor({
    editable: p.editable,
    content: withTrailingLine(p.doc),
    extensions: [
      ...documentExtensions({ fallbackDir: () => (lang === 'he' ? 'rtl' : 'ltr'), links: p.links, imageUrl: p.imageUrl, imageHandleLabel: () => t('resizeImage') }),
      Placeholder.configure({ placeholder: ({ editor: e, node }) => (e.isEmpty && node.type.name === 'paragraph' ? t(isTouch ? 'placeholderPhone' : 'placeholder') : ''), showOnlyCurrent: false }),
      suggestExtension('slashMenu', '/', controller, slashItems(t, () => fileInput.current?.click())),
      suggestExtension('noteLinkMenu', '[[', controller, (query): SuggestItem[] => {
        const q = query.replace(/\]+$/, '').trim();
        const insert = (id: string, label: string): SuggestItem['run'] => (e, range) =>
          void e.chain().focus().insertContentAt(range, [{ type: 'noteLink', attrs: { id, label } }, { type: 'text', text: ' ' }]).run();
        const found = props.current.findNotes(q).map((n) => ({ id: n.id, label: n.title || t('untitled'), hint: n.path, icon: <FileText />, run: insert(n.id, n.title) }));
        if (!q || found.some((f) => f.label === q)) return found;
        return [...found, { id: 'new', label: t('createNote', { name: q }), icon: <Plus />, run: (e, range) => insert(props.current.createLinked(q), q)(e, range) }];
      }),
    ],
    editorProps: {
      attributes: { class: 'prose', 'aria-label': t('text') },
      transformPastedHTML: cleanPastedHtml,
      handlePaste: (view, event) => {
        const current = editorRef.current;
        if (!current) return false;
        const images = imagesIn(event.clipboardData);
        const html = event.clipboardData?.getData('text/html');
        if (images.length && !html) { void insertImages(current, images); return true; }
        const text = event.clipboardData?.getData('text/plain') ?? '';
        if (html || view.state.selection.$from.parent.type.spec.code || !looksLikeMarkdown(text)) return false;
        return current.commands.insertContent(fromMarkdown(text).content ?? []);
      },
      handleDrop: (view, event) => {
        const images = imagesIn((event as DragEvent).dataTransfer);
        if (!images.length || !editorRef.current) return false;
        event.preventDefault();
        const e = event as DragEvent;
        void insertImages(editorRef.current, images, view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos);
        return true;
      },
      handleClickOn: (_view, _pos, _node, _nodePos, event) => {
        const link = (event.target as Element).closest?.('a[href]');
        if (!link || !(event.metaKey || event.ctrlKey || isTouch || !props.current.editable)) return false;
        void openUrl(link.getAttribute('href')!);
        return true;
      },
    },
    onUpdate: ({ editor: e }) => changed(e as Editor),
  }, []);
  editorRef.current = editor;

  useEffect(() => {
    p.onEditor(editor);
    return () => p.onEditor(null);
  }, [editor]);
  useEffect(() => { editor.setEditable(p.editable, false); }, [editor, p.editable]);
  useEffect(() => { if (p.focusTitle) titleEl.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const el = titleEl.current;
    if (!el) return;
    const fit = () => { el.style.height = '0'; el.style.height = `${el.scrollHeight}px`; };
    fit();
    const observer = new ResizeObserver(() => requestAnimationFrame(fit));
    observer.observe(el.parentElement!);
    return () => observer.disconnect();
  }, [titleText]);

  const setTitle = (value: string) => {
    title.current = value.replace(/\n/g, ' ');
    setTitleText(title.current);
    if (!sourceRef.current) changed(editor);
    else sourceChanged(sourceRef.current.text);
  };

  // Markdown view: the text is only converted back when it was really edited.
  const sourceRef = useRef<{ text: string; original: string; doc: JSONContent } | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const sourceDoc = (text: string) => {
    const s = sourceRef.current!;
    return text === s.original ? s.doc : applyMarkdown(s.doc, text);
  };
  const sourceChanged = (text: string) => {
    sourceRef.current!.text = text;
    setSource(text);
    const name = title.current;
    const s = sourceRef.current!;
    props.current.onChange(name, () => toBody(name, text === s.original ? s.doc : applyMarkdown(s.doc, text)));
  };
  useEffect(() => {
    if (p.source && !sourceRef.current) {
      const doc = editor.getJSON();
      const text = toMarkdown(doc);
      sourceRef.current = { text, original: text, doc };
      setSource(text);
    } else if (!p.source && sourceRef.current) {
      const { text, original } = sourceRef.current;
      if (text !== original) editor.commands.setContent(withTrailingLine(sourceDoc(text)), { emitUpdate: true });
      sourceRef.current = null;
      setSource(null);
    }
  }, [p.source, editor]);

  const hovered = useRef<{ node: Node; pos: number } | null>(null);
  const handleConfig = useMemo(() => ({ placement: lang === 'he' ? 'right-start' : 'left-start' }) as const, [lang]);
  const addBlock = () => {
    const h = hovered.current;
    if (!h) return;
    const reuse = h.node.type.name === 'paragraph' && !h.node.content.size;
    const at = reuse ? h.pos : h.pos + h.node.nodeSize;
    const chain = editor.chain();
    if (!reuse) chain.insertContentAt(at, { type: 'paragraph' });
    chain.setTextSelection(at + 1).focus().insertContent('/').run();
  };

  return (
    <article className="column">
      <textarea ref={titleEl} className="title" dir="auto" data-empty={!titleText || undefined} rows={1} value={titleText} readOnly={!p.editable}
        placeholder={t('untitled')} aria-label={t('untitled')} onChange={(e) => setTitle(e.target.value.replace(/\s*[\r\n]+\s*/g, ' '))}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); editor.commands.setTextSelection(1); editor.view.focus(); } }} />
      {source !== null && (
        <textarea className="source" value={source} readOnly={!p.editable} spellCheck={false} aria-label="Markdown" onChange={(e) => sourceChanged(e.target.value)} />
      )}
      <div hidden={source !== null}>
        <EditorContent editor={editor} />
        {p.editable && (
          <>
            {!phone && !isTouch && <DragHandle editor={editor} computePositionConfig={handleConfig} onNodeChange={({ node, pos }) => { hovered.current = node ? { node, pos } : null; }}>
              <div className="block-handle">
                <button aria-label={t('addBlock')} title={t('addBlock')} draggable={false} onClick={addBlock}><Plus /></button>
                <span className="grip" title={t('dragBlock')}><GripVertical /></span>
              </div>
            </DragHandle>}
            {!phone && <TextToolbar editor={editor} />}
            {!phone && <TableToolbar editor={editor} />}
            <ImageToolbar editor={editor} />
          </>
        )}
      </div>
      {p.bar && p.editable && !p.source && createPortal(<>{phone && <TableBar editor={editor} />}<FormatBar editor={editor} pickImage={() => fileInput.current?.click()} /></>, p.bar)}
      <SuggestPopup controller={controller} />
      <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={(e) => { void insertImages(editor, [...(e.target.files ?? [])]); e.target.value = ''; }} />
    </article>
  );
}
