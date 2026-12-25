// How long it has been each player's turn in the game so far.

import type { View } from './connection.ts';

/** Such as "4:07", or "1:02:07". It counts on during the player's turn. Undefined until the server has said it. */
export function turnTime({ game, turnTimes }: Pick<View, 'game' | 'turnTimes'>, seat: number): string | undefined {
  const time = turnTimes?.times[seat];
  if (!game || time === undefined) return undefined;
  const current = game.state.turn.currentPlayerIndex === seat;
  const seconds = Math.floor((time + (current ? Math.max(0, Date.now() - turnTimes!.at) : 0)) / 1000);
  const [hours, minutes] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60];
  const two = (number: number) => `${number}`.padStart(2, '0');
  return `${hours ? `${hours}:${two(minutes)}` : minutes}:${two(seconds % 60)}`;
}
