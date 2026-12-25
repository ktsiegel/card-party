// How far from above this browser shows the table on a computer, as chosen in the settings. Phones have only one angle.

import { useStorage } from './connection.ts';

export const ANGLES = ['high', 'low'] as const;
export type Angle = (typeof ANGLES)[number];

const KEY = 'hanabi-viewing-angle';
let angle: Angle = useStorage((storage) => storage.getItem(KEY)) === 'low' ? 'low' : 'high';
const listeners = new Set<() => void>();

export const viewingAngle = (): Angle => angle;

/** Remembers it for the next visit too, unless storage is blocked. */
export function setViewingAngle(next: Angle): void {
  if (next === angle) return;
  angle = next;
  useStorage((storage) => storage.setItem(KEY, next));
  for (const listener of listeners) listener();
}

export function onViewingAngle(listener: () => void): void {
  listeners.add(listener);
}
