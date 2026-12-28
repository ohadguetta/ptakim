import { mergeAttributes, Node } from '@tiptap/core';

export interface NoteLinkOptions {
  /** Current title of a note, or null if it no longer exists. */
  titleOf: (id: string) => string | null;
  /** Calls back whenever titles may have changed. Returns a function that stops it. */
  onTitlesChange: (callback: () => void) => () => void;
  open: (id: string) => void;
  missingLabel: () => string;
}

const unescape = (s: string) => s.replace(/\\([\\[\]])/g, '$1');
const escape = (s: string) => s.replace(/[\\[\]]/g, '\\$&').replace(/\s+/g, ' ');

/** A link to another note. It stores the note's id and shows whatever the note is called now. */
export const NoteLink = Node.create<NoteLinkOptions>({
  name: 'noteLink',
  group: 'inline',
  inline: true,
  atom: true,

  addOptions: () => ({ titleOf: () => null, onTitlesChange: () => () => {}, open: () => {}, missingLabel: () => '' }),

  addAttributes: () => ({
    id: { default: null, parseHTML: (el) => el.getAttribute('data-note-link'), renderHTML: ({ id }) => ({ 'data-note-link': id }) },
    label: { default: '', parseHTML: (el) => el.textContent, renderHTML: () => ({}) },
  }),

  parseHTML: () => [{ tag: 'a[data-note-link]', priority: 1001 }],
  renderHTML({ node, HTMLAttributes }) {
    return ['a', mergeAttributes(HTMLAttributes), this.options.titleOf(node.attrs.id) || node.attrs.label];
  },
  renderText({ node }) {
    return this.options.titleOf(node.attrs.id) || node.attrs.label;
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('a');
      dom.className = 'note-link';
      const draw = () => {
        const title = this.options.titleOf(node.attrs.id);
        dom.textContent = title ?? (node.attrs.label || this.options.missingLabel());
        dom.classList.toggle('missing', title === null);
      };
      draw();
      dom.addEventListener('click', (event) => {
        event.preventDefault();
        if (this.options.titleOf(node.attrs.id) !== null) this.options.open(node.attrs.id);
      });
      const stop = this.options.onTitlesChange(draw);
      return { dom, destroy: stop };
    };
  },

  markdownTokenName: 'noteLink',
  markdownTokenizer: {
    name: 'noteLink',
    level: 'inline',
    start: (src: string) => src.search(/\[(?:\\.|[^\]\\])*\]\(note:\/\//),
    tokenize: (src: string) => {
      const m = /^\[((?:\\.|[^\]\\])*)\]\(note:\/\/([\w-]+)\)/.exec(src);
      return m ? { type: 'noteLink', raw: m[0], text: unescape(m[1]), id: m[2] } : undefined;
    },
  },
  parseMarkdown: (token, helpers) => helpers.createNode('noteLink', { id: token.id, label: token.text }),
  renderMarkdown: (node) => `[${escape(node.attrs?.label ?? '')}](note://${node.attrs?.id})`,
});
