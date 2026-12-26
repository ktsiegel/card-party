// Where the game takes place, which the host picks in the lobby. index.html has its elements, and style.css its style.

import type { Connection, View } from './connection.ts';
import { settingSchema } from './messages.ts';
import { element } from './element.ts';

type Room = NonNullable<View['room']>;

const NAMES: Record<Room['setting'], string> = { nightLake: 'Night lake', river: 'River', rave: 'Rave', snow: 'Après-ski', gym: 'Gym' };

/** Returns what shows the room's setting. */
export function makeSettingPicker(connection: Connection, lobby: HTMLElement): (room: Room, connected: boolean) => void {
  const title = lobby.querySelector<HTMLElement>('#settings-title')!;
  const buttons = settingSchema.options.map((setting) => {
    const button = element('button', element('span', NAMES[setting]));
    button.setAttribute('type', 'button');
    button.className = setting; // For its picture.
    button.addEventListener('click', () => {
      if (button.getAttribute('aria-disabled') !== 'true') {
        connection.send({ type: 'chooseSetting', setting });
      }
    });
    return { setting, button };
  });
  lobby.querySelector('#settings div')!.append(...buttons.map(({ button }) => button));

  return ({ players, seat, host, setting: chosen }, connected) => {
    const isHost = seat === host;
    title.textContent = isHost ? 'Scenery' : `${players[host]!.name}’s scenery`;
    for (const { setting, button } of buttons) {
      button.hidden = !isHost && setting !== chosen;
      button.setAttribute('aria-pressed', `${setting === chosen}`);
      button.setAttribute('aria-disabled', `${!isHost || !connected}`);
    }
  };
}
