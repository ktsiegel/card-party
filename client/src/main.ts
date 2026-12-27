import './zod-setup';
import animals from './animals.webp';
import { connect } from './connection';
import { showFeedback } from './feedback';
import { showHatPicker } from './hat-picker';
import { showLobby } from './lobby';
import { showOptions } from './options';
import { stopPullToRefresh } from './pull-to-refresh';
import { makeSounds } from './sound';
import { showStartScreen } from './start-screen';
import { showUpdateBanner } from './update-banner';

// Three.js and the scene are most of the page. They come by themselves, so that the screens before the game can be used at once.
const table = import('./table');
// So that the lobby has its pictures from the start.
new Image().src = animals;

stopPullToRefresh();
const connection = connect();
showUpdateBanner(connection, document.querySelector<HTMLElement>('#update')!, document.querySelector<HTMLMetaElement>('meta[name=build]')?.content);
const startOver = showStartScreen(connection, document.querySelector<HTMLElement>('#start')!);
showLobby(connection, document.querySelector<HTMLElement>('#lobby')!, startOver);
const find = (id: string) => document.querySelector<HTMLElement>(`#${id}`)!;
showHatPicker(connection, document.querySelector<HTMLDialogElement>('#hat-picker')!, [find('customize'), document.querySelector<HTMLElement>('#watching .customize')!]);
showFeedback(connection, { start: find('feedback-start'), game: find('feedback-game') }, document.querySelector<HTMLDialogElement>('#feedback')!);
// The sounds would slow down the table, which everyone waits for.
const sounds = makeSounds(document.querySelector<HTMLButtonElement>('#sound')!, table);
showOptions(connection, sounds, { start: find('options-start'), game: find('options-game') }, document.querySelector<HTMLDialogElement>('#options')!);

const message = document.querySelector<HTMLElement>('#message')!;
try {
  const { showTable } = await table;
  await showTable(connection, sounds, message);
} catch (error) {
  console.error(error);
  message.textContent = 'The table could not be loaded. Check your internet connection, then reload the page.';
  message.hidden = false;
}
