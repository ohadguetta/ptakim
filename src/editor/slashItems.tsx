import type { Editor, Range } from '@tiptap/core';
import { FileText, Heading1, Heading2, Heading3, Image, List, ListOrdered, ListTodo, Minus, SquareCode, Table, TextQuote, Type } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Key, Translate } from '../i18n';
import type { SuggestItem } from './suggest';

type Chain = ReturnType<Editor['chain']>;

/** Items of the `/` menu. Search words cover both languages, whichever one the app is set to. */
export function slashItems(t: Translate, pickImage: () => void) {
  const block = (key: Key, icon: ReactNode, words: string, apply: (c: Chain) => Chain): SuggestItem & { words: string } => ({
    id: key, label: t(key), hint: t(`${key}Hint` as Key), icon, words,
    run: (editor: Editor, range: Range) => { apply(editor.chain().focus().deleteRange(range)).run(); },
  });
  const items = [
    block('text', <Type />, 'text paragraph טקסט פסקה', (c) => c.setParagraph()),
    block('h1', <Heading1 />, 'h1 heading title כותרת גדולה', (c) => c.setHeading({ level: 1 })),
    block('h2', <Heading2 />, 'h2 heading title כותרת בינונית', (c) => c.setHeading({ level: 2 })),
    block('h3', <Heading3 />, 'h3 heading title כותרת קטנה', (c) => c.setHeading({ level: 3 })),
    block('taskList', <ListTodo />, 'todo task checkbox משימות רשימה', (c) => c.toggleTaskList()),
    block('bulletList', <List />, 'bullet list תבליטים רשימה', (c) => c.toggleBulletList()),
    block('orderedList', <ListOrdered />, 'numbered ordered list ממוספרת רשימה מספרים', (c) => c.toggleOrderedList()),
    block('table', <Table />, 'table טבלה', (c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true })),
    { ...block('image', <Image />, 'image picture photo תמונה', (c) => c), run: (e: Editor, r: Range) => { e.chain().focus().deleteRange(r).run(); pickImage(); } },
    block('quote', <TextQuote />, 'quote ציטוט', (c) => c.toggleBlockquote()),
    block('code', <SquareCode />, 'code קוד', (c) => c.setCodeBlock()),
    block('divider', <Minus />, 'divider line hr קו מפריד', (c) => c.setHorizontalRule()),
    block('noteLink', <FileText />, 'link note page קישור פתק', (c) => c.insertContent('[[')),
  ];
  return (query: string): SuggestItem[] => {
    const q = query.trim().toLowerCase();
    return q ? items.filter((i) => `${i.label} ${i.words}`.toLowerCase().includes(q)) : items;
  };
}
