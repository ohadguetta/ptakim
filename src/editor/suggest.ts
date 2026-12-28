import { Extension, type Editor, type Range } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import Suggestion from '@tiptap/suggestion';
import type { ReactNode } from 'react';

export interface SuggestItem { id: string; label: string; hint?: string; icon?: ReactNode; run: (editor: Editor, range: Range) => void }
export interface SuggestState { items: SuggestItem[]; index: number; rect: DOMRect; dir: string; pick: (item: SuggestItem) => void }

/** Holds the open suggestion list, so React can draw it outside the editor. */
export class SuggestController {
  state: SuggestState | null = null;
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => void this.listeners.delete(fn); };
  snapshot = () => this.state;
  set(state: SuggestState | null) { this.state = state; this.listeners.forEach((fn) => fn()); }

  key(event: KeyboardEvent): boolean {
    const s = this.state;
    if (!s || event.isComposing) return false;
    if (event.key === 'Escape') { this.set(null); return true; }
    if (!s.items.length) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      this.set({ ...s, index: (s.index + (event.key === 'ArrowDown' ? 1 : -1) + s.items.length) % s.items.length });
      return true;
    }
    if (event.key === 'Enter' || event.key === 'Tab') { s.pick(s.items[s.index]); return true; }
    return false;
  }
}

export function suggestExtension(name: string, char: string, controller: SuggestController, find: (query: string) => SuggestItem[]) {
  return Extension.create({
    name,
    addProseMirrorPlugins() {
      return [Suggestion<SuggestItem, SuggestItem>({
        pluginKey: new PluginKey(name),
        editor: this.editor,
        char,
        allowSpaces: char === '[[',
        allowedPrefixes: char === '[[' ? null : [' '],
        allow: ({ state, range }) => !state.doc.resolve(range.from).parent.type.spec.code,
        items: ({ query }) => find(query),
        command: ({ editor, range, props }) => props.run(editor, range),
        render: () => {
          const show = (p: { items: SuggestItem[]; clientRect?: (() => DOMRect | null) | null; command: (i: SuggestItem) => void; editor: Editor }) => {
            const rect = p.clientRect?.();
            if (!rect) return controller.set(null);
            const at = p.editor.view.domAtPos(p.editor.state.selection.from).node;
            const el = at instanceof Element ? at : at.parentElement;
            controller.set({ items: p.items, index: 0, rect, dir: el ? getComputedStyle(el).direction : 'rtl', pick: p.command });
          };
          return { onStart: show, onUpdate: show, onKeyDown: ({ event }) => controller.key(event), onExit: () => controller.set(null) };
        },
      })];
    },
  });
}
