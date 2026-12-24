/** A finger that moves less than this, in CSS pixels, is still tapping. Safari starts a pull a little later. */
const TAP = 5;

/**
 * Keeps a finger that pulls the page down from loading it again. `overscroll-behavior` in style.css does it in most
 * browsers, but not in Safari on an iPhone: https://bugs.webkit.org/show_bug.cgi?id=275947
 */
export function stopPullToRefresh(): void {
  let from = { x: 0, y: 0 };
  document.addEventListener('touchstart', ({ touches }) => (from = { x: touches[0]!.clientX, y: touches[0]!.clientY }), { passive: true });
  document.addEventListener(
    'touchmove',
    (event) => {
      const { touches, target } = event;
      const { clientX, clientY } = touches[0]!;
      const down = clientY - from.y;
      // Two fingers zoom, and one moves a page that is zoomed in.
      if (touches.length > 1 || (visualViewport?.scale ?? 1) > 1.01 || down < TAP || down <= Math.abs(clientX - from.x)) return;
      for (let at = target as Element | null; at; at = at.parentElement) {
        if (at.scrollTop > 0) return; // It can still scroll back up.
      }
      if (event.cancelable) event.preventDefault();
    },
    { passive: false },
  );
}
