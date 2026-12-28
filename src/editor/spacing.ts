import { Extension } from '@tiptap/core';

/** Line spacings that can be chosen for a paragraph. Without one, it follows the app's setting. */
export const SPACINGS = ['1', '1.15', '1.5', '2'] as const;

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    spacing: { setSpacing: (value: string | null) => ReturnType };
  }
}

const types = ['paragraph', 'heading'];

/** Stored as `data-line`. The stylesheet turns it into both line height and the gap after the paragraph. */
export const Spacing = Extension.create({
  name: 'spacing',
  addGlobalAttributes() {
    return [{ types, attributes: { spacing: {
      default: null,
      parseHTML: (el) => (SPACINGS.find((s) => s === el.getAttribute('data-line')) ?? null),
      renderHTML: ({ spacing }) => (spacing ? { 'data-line': spacing } : {}),
    } } }];
  },
  addCommands() {
    return {
      setSpacing: (spacing) => ({ commands }) => types.map((type) => commands.updateAttributes(type, { spacing })).some(Boolean),
    };
  },
});
