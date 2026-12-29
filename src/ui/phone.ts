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

    // The screen follows the finger, then either leaves or springs back.
    let swipe: { x: number; y: number; moving: boolean; at: number; speed: number; last: number } | null = null;
    const app = () => document.querySelector<HTMLElement>('.app')!;
    const across = (x: number) => (x - swipe!.x) * (root.dir === 'rtl' ? -1 : 1);
    const down = (e: TouchEvent) => {
      const { clientX: x, clientY: y } = e.touches[0];
      const edge = root.dir === 'rtl' ? innerWidth - x : x;
      const busy = 'side' in app().dataset || document.querySelector('dialog[open]:not([inert]), .menu-backdrop');
      if (swipe?.moving) end(false);
      swipe = e.touches.length === 1 && edge < 24 && !busy ? { x, y, moving: false, at: e.timeStamp, speed: 0, last: 0 } : null;
    };
    const move = (e: TouchEvent) => {
      if (!swipe) return;
      const by = across(e.touches[0].clientX);
      if (!swipe.moving) {
        const aside = Math.abs(e.touches[0].clientY - swipe.y);
        if (aside > 10 && aside > by) swipe = null;
        if (!swipe || by < 8) return;
        swipe.moving = true;
        app().dataset.dragging = '';
        (document.activeElement as HTMLElement | null)?.blur();
      }
      swipe.speed = (by - swipe.last) / Math.max(1, e.timeStamp - swipe.at);
      swipe.last = by;
      swipe.at = e.timeStamp;
      app().style.setProperty('--away', String(Math.min(1, Math.max(0, by / innerWidth))));
    };
    const end = (leave: boolean) => {
      delete app().dataset.dragging;
      app().style.removeProperty('--away');
      swipe = null;
      if (leave) back();
    };
    const up = (e: TouchEvent) => {
      if (!swipe?.moving) { swipe = null; return; }
      const speed = e.timeStamp - swipe.at > 80 ? 0 : swipe.speed;
      end(e.type === 'touchend' && speed > -.2 && (swipe.last > innerWidth / 2 || speed > .4));
    };
    addEventListener('touchstart', down, { passive: true });
    addEventListener('touchmove', move, { passive: true });
    addEventListener('touchend', up, { passive: true });
    addEventListener('touchcancel', up, { passive: true });
    return () => {
      view?.removeEventListener('resize', fit);
      view?.removeEventListener('scroll', fit);
      removeEventListener('touchstart', down);
      removeEventListener('touchmove', move);
      removeEventListener('touchend', up);
      removeEventListener('touchcancel', up);
      if (swipe?.moving) end(false);
      delete root.dataset.phone;
      delete root.dataset.keyboard;
    };
  }, [phone, back]);
}
