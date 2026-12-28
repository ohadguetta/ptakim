import { Extension } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export type Dir = 'rtl' | 'ltr';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    direction: {
      /** Fixes the direction of the selected blocks. Choosing the fixed direction again returns to automatic. */
      setBlockDirection: (dir: Dir) => ReturnType;
    };
  }
}

/** Hebrew, Arabic, Syriac, Thaana, N'Ko and their presentation forms. */
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/u;
const LETTER = /\p{L}/u;

/** Direction of the first letter, or null when there are no letters. */
export function detectDirection(text: string): Dir | null {
  const letter = LETTER.exec(text);
  return letter ? (RTL.test(letter[0]) ? 'rtl' : 'ltr') : null;
}

const BLOCKS = ['paragraph', 'heading', 'bulletList', 'orderedList', 'taskList', 'blockquote', 'table'];

/** Text of a block without inline code, so a Hebrew line that starts with code stays right to left. */
function proseOf(node: Node): string {
  let prose = '';
  node.descendants((n) => {
    if (n.isText && !n.marks.some((m) => m.type.name === 'code')) prose += n.text;
    else if (n.type.name === 'noteLink') prose += n.attrs.label ?? '';
    else if (n.isBlock) prose += ' ';
  });
  return prose;
}

/** Resolves the direction of every block. An empty block follows the one above it. */
export function resolveDirections(doc: Node, fallback: Dir): { pos: number; size: number; dir: Dir; side: Dir }[] {
  const out: { pos: number; size: number; dir: Dir; side: Dir }[] = [];
  let previous = fallback;
  doc.forEach((block, pos) => {
    if (block.type.name === 'codeBlock') return void out.push({ pos, size: block.nodeSize, dir: 'ltr', side: 'ltr' });
    const side: Dir = block.attrs.dir ?? detectDirection(proseOf(block)) ?? previous;
    previous = side;
    out.push({ pos, size: block.nodeSize, dir: side, side });
    if (block.isTextblock) return;
    // Inside lists, quotes and tables each line reads in its own direction, but aligns with the whole block.
    block.descendants((n, at) => {
      if (n.type.name === 'codeBlock') out.push({ pos: pos + 1 + at, size: n.nodeSize, dir: 'ltr', side: 'ltr' });
      else if (n.isTextblock) out.push({ pos: pos + 1 + at, size: n.nodeSize, dir: block.attrs.dir ?? detectDirection(proseOf(n)) ?? side, side });
      return !n.isTextblock;
    });
  });
  return out;
}

export const Direction = Extension.create<{ fallback: () => Dir }>({
  name: 'direction',
  addOptions: () => ({ fallback: () => 'rtl' as Dir }),

  addGlobalAttributes() {
    return [{
      types: BLOCKS,
      attributes: {
        dir: {
          default: null,
          // Pasted pages often carry `dir`; only our own marker counts as a choice made by the user.
          parseHTML: (el) => el.getAttribute('data-dir'),
          renderHTML: ({ dir }) => (dir ? { dir, 'data-dir': dir } : {}),
        },
      },
    }];
  },

  addCommands() {
    return {
      setBlockDirection: (dir) => ({ state, tr, dispatch }) => {
        const { from, to } = state.selection;
        const picked: { node: Node; pos: number }[] = [];
        state.doc.forEach((node, pos) => {
          if (pos < to && pos + node.nodeSize > from && BLOCKS.includes(node.type.name)) picked.push({ node, pos });
        });
        if (!picked.length) return false;
        const next = picked.every((p) => p.node.attrs.dir === dir) ? null : dir;
        if (dispatch) for (const p of picked) tr.setNodeAttribute(p.pos, 'dir', next);
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    const build = (doc: Node) =>
      DecorationSet.create(doc, resolveDirections(doc, this.options.fallback()).map((d) =>
        Decoration.node(d.pos, d.pos + d.size, { dir: d.dir, 'data-side': d.side })));
    const key = new PluginKey<DecorationSet>('direction');
    return [new Plugin<DecorationSet>({
      key,
      state: {
        init: (_, state) => build(state.doc),
        apply: (tr, old) => (tr.docChanged ? build(tr.doc) : old),
      },
      props: { decorations: (state) => key.getState(state) },
    })];
  },
});
