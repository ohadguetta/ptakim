import { useEffect, useSyncExternalStore } from 'react';

/** Phones, upright or on their side. The Mac window cannot be made this small. */
const query = matchMedia('(max-width: 700px), (max-height: 500px) and (hover: none)');
const subscribe = (fn: () => void) => { query.addEventListener('change', fn); return () => query.removeEventListener('change', fn); };
export const usePhone = () => useSyncExternalStore(subscribe, () => query.matches);

/** A finger rather than a mouse: no hovering, and dragging scrolls. */
export const isTouch = matchMedia('(hover: none)').matches;

/** Keeps the app in the part of the screen that the keyboard leaves free, and lets a swipe from the edge go back. */
export function usePhoneScreen(phone: boolean, back: () => void): void {
  useEffect(() => {
    const root = document.documentElement;
    if (!phone) return;
    root.dataset.phone = '';
    const view = window.visualViewport;
    const fit = () => {
      if (!view) return;
      root.style.setProperty('--app-height', `${view.height}px`);
      root.style.setProperty('--app-top', `${view.offsetTop}px`);
      root.toggleAttribute('data-keyboard', innerHeight - view.height > 120);
    };
    fit();
    view?.addEventListener('resize', fit);
    view?.addEventListener('scroll', fit);

    let start: { x: number; y: number } | null = null;
    const down = (e: TouchEvent) => {
      const { clientX: x, clientY: y } = e.touches[0];
      const edge = root.dir === 'rtl' ? innerWidth - x : x;
      start = e.touches.length === 1 && edge < 24 ? { x, y } : null;
    };
    const up = (e: TouchEvent) => {
      if (!start) return;
      const { clientX, clientY } = e.changedTouches[0];
      const across = (clientX - start.x) * (root.dir === 'rtl' ? -1 : 1);
      if (across > 70 && Math.abs(clientY - start.y) < across / 2) back();
      start = null;
    };
    addEventListener('touchstart', down, { passive: true });
    addEventListener('touchend', up, { passive: true });
    return () => {
      view?.removeEventListener('resize', fit);
      view?.removeEventListener('scroll', fit);
      removeEventListener('touchstart', down);
      removeEventListener('touchend', up);
      delete root.dataset.phone;
      delete root.dataset.keyboard;
    };
  }, [phone, back]);
}
