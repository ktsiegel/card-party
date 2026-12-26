// The banner that tells players to refresh, once the server has a newer page than theirs. index.html has the elements, and style.css their style.

import type { Connection } from './connection.ts';
import { isStopped } from './start-screen.ts';

/** How long until it asks again after an answer didn't come, in milliseconds. */
export const RETRY = 30_000;

/** `nameBuild` in vite.config.ts puts this in the page. */
const readBuild = (html: string) => /<meta name="build" content="(\w+)">/.exec(html)?.[1];

/**
 * An update restarts the server, and so ends every connection. That is why it is enough to look at each new
 * connection whether the server's page is still the one that is open, whose build is `current`. Without one, in
 * `npm run dev`, it never looks. The banner stays until the player refreshes or dismisses it, and comes back after
 * the next update.
 */
export function showUpdateBanner(connection: Pick<Connection, 'view' | 'subscribe'>, banner: HTMLElement, current: string | undefined): void {
  if (!current) return;
  const [text, refresh, dismiss] = [banner.querySelector('p')!, banner.querySelector('.refresh')!, banner.querySelector('.dismiss')!];
  /** The latest build that the server is known to have. */
  let latest = current;
  let dismissed: string | undefined;
  let connected = false;
  let retry: ReturnType<typeof setTimeout> | undefined;

  function show(): void {
    // The start screen then says to reload, and why.
    const hidden = latest === current || latest === dismissed || isStopped(connection.view());
    if (hidden === banner.hidden) return;
    banner.hidden = hidden;
    // Changed after it appears, so that a screen reader reads it out.
    text.textContent = hidden ? '' : 'Refresh to get new changes.';
  }

  async function look(): Promise<void> {
    clearTimeout(retry);
    try {
      const answer = await fetch('/', { cache: 'no-cache', signal: AbortSignal.timeout(20_000) });
      if (!answer.ok) throw new Error(`The page came with status ${answer.status}.`);
      latest = readBuild(await answer.text()) ?? latest;
      show();
    } catch {
      clearTimeout(retry);
      // Otherwise the next connection looks.
      if (connected) retry = setTimeout(look, RETRY);
    }
  }

  function update(): void {
    const before = connected;
    connected = connection.view().status === 'connected';
    if (connected && !before) void look();
    if (!connected) clearTimeout(retry);
    show();
  }

  // The clues of a card that someone looked up stay.
  banner.addEventListener('click', (event) => event.stopPropagation());
  refresh.addEventListener('click', () => location.reload());
  dismiss.addEventListener('click', () => {
    dismissed = latest;
    show();
  });
  connection.subscribe(update);
  update();
}
