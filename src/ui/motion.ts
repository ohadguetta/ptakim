import { useLayoutEffect, type RefObject } from 'react';

/** The curve iOS uses for screens and sheets: quick to start, slow to settle. */
export const EASE = 'cubic-bezier(.32, .72, 0, 1)';
/** How long a screen takes to slide. The same as --slide in app.css. */
export const SLIDE = 450;

/** Only phones animate, and not when the user has asked iOS for less motion. */
export const moves = () => 'phone' in document.documentElement.dataset && !matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Leaves a lifeless copy of an element behind to animate, because React removes the real one at once. */
function ghost(el: HTMLElement, host: Element, frames: Keyframe[], ms: number): void {
  const r = el.getBoundingClientRect();
  const copy = el.cloneNode(true) as HTMLElement;
  copy.inert = true;
  Object.assign(copy.style, {
    position: 'fixed', inset: 'auto', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`,
    maxWidth: 'none', maxHeight: 'none', margin: '0', translate: 'none', animation: 'none', pointerEvents: 'none', zIndex: '60',
  });
  host.append(copy);
  copy.scrollTop = el.scrollTop;
  copy.animate(frames, { duration: ms, easing: EASE, fill: 'forwards' });
  setTimeout(() => copy.remove(), ms);
}

const fadeOut: Keyframe[] = [{ opacity: 1, scale: 1 }, { opacity: 0, scale: .94 }];

/** Animates an element out when its component goes away. */
export function useExit(ref: RefObject<HTMLElement | null>, kind: 'popup' | 'sheet' | 'notice'): void {
  useLayoutEffect(() => {
    const el = ref.current!;
    const host = el.closest('.format-bar, .toolbar') ? el.parentElement! : el.closest('.app')!;
    return () => {
      if (!moves() || !host.isConnected) return;
      if (kind === 'popup') return ghost(el, host, fadeOut, 180);
      if (kind === 'notice') return ghost(el, host, [{ translate: '0 0', opacity: 1 }, { translate: '0 -120%', opacity: 0 }], 300);
      const shade = document.createElement('div');
      shade.className = 'sheet-shade';
      host.append(shade);
      shade.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: 'forwards' });
      setTimeout(() => shade.remove(), 300);
      const sheet = 'sheet' in el.dataset;
      ghost(el, host, sheet ? [{ translate: '0 0' }, { translate: `0 ${innerHeight - el.getBoundingClientRect().top}px` }] : fadeOut, sheet ? 350 : 200);
    };
  }, []);
}
