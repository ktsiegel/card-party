// The page at /feedback, which lists what players sent. Its link has the key after `#`, which browsers never send to any
// server by themselves.

import { element } from './element.ts';

interface Entry {
  sent_at: number;
  text: string;
  player: string;
  variant: string;
  device: string;
  version: string;
}

const note = document.querySelector<HTMLElement>('#entries-note')!;
const list = document.querySelector<HTMLElement>('#entries')!;

async function show(): Promise<void> {
  list.replaceChildren();
  const key = location.hash.slice(1);
  if (!key) {
    note.textContent = 'This page opens only with its secret link.';
    return;
  }
  note.textContent = 'Loading…';
  try {
    const answer = await fetch('/feedback/entries', { headers: { Authorization: `Bearer ${key}` } });
    if (answer.status === 401) {
      note.textContent = 'This link is wrong or out of date.';
      return;
    }
    if (!answer.ok) throw new Error(`${answer.status}`);
    const entries: Entry[] = await answer.json();
    note.textContent = entries.length === 0 ? 'No feedback yet.' : `${entries.length} in all, the newest first.`;
    list.replaceChildren(...entries.map(row));
  } catch {
    note.textContent = 'The feedback couldn’t be loaded. Reload the page to try again.';
  }
}

function row({ sent_at, text, player, variant, device, version }: Entry): HTMLElement {
  const when = new Date(sent_at * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const words = element('p', text);
  words.dir = 'auto';
  const details = [variant && `Variant: ${variant}`, version && `Version: ${version}`, device].filter(Boolean).join(' · ');
  return element('li', element('header', element('bdi', player || 'No name'), element('small', when)), words, element('small', details));
}

window.addEventListener('hashchange', () => void show());
void show();
