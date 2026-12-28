import Image from '@tiptap/extension-image';

const MIN_WIDTH = 48;

/**
 * Images are stored as `image://name` and shown through whatever address the store gives for that name.
 * Dragging either side changes the width; double-clicking a side returns to the original size.
 */
export const NoteImage = Image.extend<{ resolve: (name: string) => string; handleLabel: () => string } & Record<string, unknown>>({
  addOptions() {
    return { ...this.parent?.(), inline: false, allowBase64: false, HTMLAttributes: {}, resize: false, resolve: (name: string) => name, handleLabel: () => '' } as never;
  },
  addNodeView() {
    return ({ node, editor, getPos }) => {
      let current = node;
      const dom = document.createElement('div');
      dom.className = 'image-block';
      const img = document.createElement('img');
      img.draggable = false;
      dom.append(img);

      const draw = () => {
        const src = String(current.attrs.src ?? '');
        const url = src.startsWith('image://') ? this.options.resolve(src.slice(8)) : src;
        if (img.getAttribute('src') !== url) img.src = url;
        img.alt = current.attrs.alt ?? '';
        img.style.width = current.attrs.width ? `${parseInt(current.attrs.width, 10)}px` : '';
        dom.dataset.align = current.attrs.textAlign ?? '';
      };
      const setWidth = (width: number | null) => {
        const pos = getPos();
        if (typeof pos === 'number' && editor.isEditable) editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'width', width));
      };

      for (const side of ['left', 'right'] as const) {
        const handle = document.createElement('span');
        handle.className = `image-handle ${side}`;
        handle.title = this.options.handleLabel();
        handle.addEventListener('pointerdown', (down) => {
          if (down.button !== 0) return;
          down.preventDefault();
          down.stopPropagation();
          handle.setPointerCapture(down.pointerId);
          const start = img.getBoundingClientRect().width;
          const limit = dom.parentElement?.clientWidth ?? start;
          // A centered image grows on both sides, so it needs twice the change to follow the pointer.
          const factor = (side === 'right' ? 1 : -1) * (current.attrs.textAlign === 'center' ? 2 : 1);
          let width = start;
          dom.classList.add('resizing');
          const move = (e: PointerEvent) => {
            width = Math.round(Math.min(limit, Math.max(MIN_WIDTH, start + (e.clientX - down.clientX) * factor)));
            img.style.width = `${width}px`;
          };
          const stop = (e: PointerEvent) => {
            handle.removeEventListener('pointermove', move);
            handle.removeEventListener('pointerup', stop);
            handle.removeEventListener('pointercancel', stop);
            dom.classList.remove('resizing');
            if (e.type === 'pointerup' && width !== start) setWidth(width);
            else draw();
          };
          handle.addEventListener('pointermove', move);
          handle.addEventListener('pointerup', stop);
          handle.addEventListener('pointercancel', stop);
        });
        handle.addEventListener('dblclick', () => setWidth(null));
        dom.append(handle);
      }

      draw();
      return {
        dom,
        update: (next) => {
          if (next.type !== current.type) return false;
          current = next;
          draw();
          return true;
        },
        stopEvent: (event) => (event.target as Element).classList?.contains('image-handle') ?? false,
        ignoreMutation: () => true,
      };
    };
  },
});
