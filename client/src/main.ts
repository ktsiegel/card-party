import animals from './animals.webp';
import './zod-setup';
import { connect } from './connection';
import { showLobby } from './lobby';
import { showStartScreen } from './start-screen';

// Three.js and the scene are most of the page. They come by themselves, so that the screens before the game can be used at once.
const table = import('./table');
// So that the lobby has its pictures from the start.
new Image().src = animals;

const connection = connect();
const startOver = showStartScreen(connection, document.querySelector<HTMLElement>('#start')!);
showLobby(connection, document.querySelector<HTMLElement>('#lobby')!, startOver);

const message = document.querySelector<HTMLElement>('#message')!;
try {
  const { showTable } = await table;
  await showTable(connection, message);
} catch (error) {
  console.error(error);
  message.textContent = 'The table could not be loaded. Check your internet connection, then reload the page.';
  message.hidden = false;
}
