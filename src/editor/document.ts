import type { JSONContent } from '@tiptap/core';
import type { NoteBody } from '../store/NoteStore';

export const emptyDoc = (): JSONContent => ({ type: 'doc', content: [{ type: 'paragraph' }] });

/** The editor always ends with an empty line. Adding it before opening means opening a note is not an edit. */
export function withTrailingLine(doc: JSONContent): JSONContent {
  const blocks = doc.content ?? [];
  return blocks.at(-1)?.type === 'paragraph' ? doc : { ...doc, content: [...blocks, { type: 'paragraph' }] };
}

function walk(node: JSONContent, visit: (n: JSONContent) => void) {
  visit(node);
  node.content?.forEach((child) => walk(child, visit));
}

const TEXTBLOCKS = new Set(['paragraph', 'heading', 'codeBlock']);

export function extractText(doc: JSONContent): string {
  let out = '';
  const visit = (n: JSONContent) => {
    if (n.type === 'text') out += n.text ?? '';
    else if (n.type === 'noteLink') out += n.attrs?.label ?? '';
    else if (n.type === 'hardBreak') out += '\n';
    n.content?.forEach(visit);
    if (TEXTBLOCKS.has(n.type ?? '')) out += '\n';
  };
  visit(doc);
  return out.trim();
}

export function extractLinks(doc: JSONContent): string[] {
  const ids = new Set<string>();
  walk(doc, (n) => { if (n.type === 'noteLink' && n.attrs?.id) ids.add(n.attrs.id); });
  return [...ids];
}

export const toBody = (title: string, doc: JSONContent): NoteBody =>
  ({ title, content: JSON.stringify(doc), text: extractText(doc), links: extractLinks(doc) });

/** Whether a note has nothing in it: no title, text, image or other block. */
export function isEmptyNote(title: string, doc: JSONContent): boolean {
  const blank = (n: JSONContent): boolean => (n.type === 'text' ? !n.text?.trim()
    : ['doc', 'paragraph', 'heading', 'blockquote', 'bulletList', 'orderedList', 'taskList', 'listItem', 'taskItem', 'codeBlock', 'hardBreak'].includes(n.type ?? '') && (n.content ?? []).every(blank));
  return !title.trim() && blank(doc);
}

/** Whether pasted plain text is clearly written in Markdown. */
export function looksLikeMarkdown(text: string): boolean {
  return /^(#{1,6} |\s*[-*+] |\s*\d+\. |> |```|\|.+\|\s*$)/m.test(text) || /\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\)|`[^`\n]+`/.test(text);
}

/** Drops colors, fonts and sizes that other apps and pages put on copied text. Text copied from a note keeps them. */
export function cleanPastedHtml(html: string): string {
  if (html.includes('data-pm-slice')) return html;
  const page = new DOMParser().parseFromString(html, 'text/html');
  for (const el of page.querySelectorAll<HTMLElement>('[style]')) {
    for (const name of ['color', 'background', 'background-color', 'font', 'font-size', 'font-family', 'text-align']) el.style.removeProperty(name);
  }
  return page.body.innerHTML;
}
