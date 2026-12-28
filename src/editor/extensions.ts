import type { Extensions, JSONContent } from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { MarkdownManager } from '@tiptap/markdown';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import TextAlign from '@tiptap/extension-text-align';
import { BackgroundColor, Color, FontFamily, FontSize, TextStyle } from '@tiptap/extension-text-style';
import { Spacing } from './spacing';
import StarterKit from '@tiptap/starter-kit';
import { Direction, type Dir } from './direction';
import { NoteImage } from './noteImage';
import { NoteLink, type NoteLinkOptions } from './noteLink';

export interface SchemaOptions {
  fallbackDir?: () => Dir;
  links?: Partial<NoteLinkOptions>;
  imageUrl?: (name: string) => string;
  imageHandleLabel?: () => string;
}

/** The extensions that define what a document can contain, shared by the editor and the Markdown converter. */
export function documentExtensions(o: SchemaOptions = {}): Extensions {
  return [
    StarterKit.configure({ link: { openOnClick: false, defaultProtocol: 'https' }, dropcursor: { width: 2, class: 'drop-cursor' } }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: false } }),
    TextStyle, Color, BackgroundColor, FontSize, FontFamily, Subscript, Superscript,
    TextAlign.configure({ types: ['paragraph', 'heading', 'image'] }),
    Spacing,
    NoteImage.configure({ ...(o.imageUrl && { resolve: o.imageUrl }), ...(o.imageHandleLabel && { handleLabel: o.imageHandleLabel }) }),
    NoteLink.configure(o.links ?? {}),
    Direction.configure(o.fallbackDir ? { fallback: o.fallbackDir } : {}),
  ];
}

let manager: MarkdownManager | undefined;
const markdown = () => (manager ??= new MarkdownManager({ extensions: documentExtensions() }));

export const toMarkdown = (doc: JSONContent): string => markdown().serialize(doc).trim() + '\n';
export function fromMarkdown(text: string): JSONContent {
  const doc = markdown().parse(text);
  return doc.content?.length ? doc : { type: 'doc', content: [{ type: 'paragraph' }] };
}

/**
 * Rebuilds a document from edited Markdown. Blocks whose Markdown did not change are taken from the original,
 * so they keep what Markdown cannot express: colors, sizes, alignment, line spacing, direction and image widths.
 */
export function applyMarkdown(original: JSONContent, text: string): JSONContent {
  const known = new Map<string, JSONContent[]>();
  const key = (block: JSONContent) => toMarkdown({ type: 'doc', content: [block] });
  for (const block of original.content ?? []) known.set(key(block), [...(known.get(key(block)) ?? []), block]);
  const next = fromMarkdown(text);
  return { ...next, content: next.content?.map((block) => known.get(key(block))?.shift() ?? block) };
}
