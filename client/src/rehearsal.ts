// Gets a game's cards and animals ready while people are in the lobby, so that the game starts without a wait.

import { addCatalogVariants, type CardOrder, gameReducer, getDefaultMetadata, getDefaultVariant, getInitialGameState, type KnownCardIdentity, type PlayerIndex } from '@hanabi-live/game';
import { Group } from 'three/webgpu';
import type { Game } from './connection.ts';
import type { Avatar, Hat } from './messages.ts';
import type { Seats } from './scene/animals/seats.ts';
import { makeCards } from './scene/cards.ts';
import { makeHands } from './scene/hands.ts';
import { makeLabel } from './scene/label.ts';
import type { GameScene } from './scene/scene.ts';
import { type Frame, TABLE_TOP } from './scene/setting.ts';
import { makeTablePieces } from './scene/table-pieces.ts';
import type { TableView } from './scene/table-view.ts';
import { makeQuiet } from './shaders.ts';

/** The players that the table is laid for in the lobby. */
export const PLAYERS = 4;
/** So small that none of it shows, but it is still drawn. */
const TINY = 1e-4;

/** Someone's animal, and its hat. */
interface Coming {
  avatar: Avatar;
  hat?: Hat | undefined;
}

/** A game with cards on the table, all with the same face, so that only one has to be painted. */
function dummyGame(): Game {
  const { id, name, recipe, suits } = getDefaultVariant();
  const variant = { id, name, recipe, suits: suits.map((suit) => suit.name) };
  addCatalogVariants([variant]); // The rules look it up. A real game replaces it with the server's.
  const metadata = getDefaultMetadata(PLAYERS, recipe);
  const face: KnownCardIdentity = { suitIndex: 0, rank: 1 };
  const orders = Array.from({ length: PLAYERS * 4 }, (_, i) => i as CardOrder);
  const dealt = orders.reduce((now, order) => {
    const playerIndex = Math.floor(order / 4) as PlayerIndex;
    return gameReducer(now, { type: 'draw', playerIndex, order, ...(playerIndex ? face : { suitIndex: -1, rank: -1 }) }, 'seat', metadata);
  }, getInitialGameState(metadata));
  // A teammate has a clue, as clued cards glow.
  const clue = { type: 'rank', rank: 1 } as const;
  const state = gameReducer(dealt, { type: 'clue', clue, playerIndex: 0, receiverIndex: 1, orders: orders.slice(4, 8), ignoreNegative: false }, 'seat', metadata);
  const shown = Object.fromEntries(orders.slice(4).map((order) => [order, face]));
  return { number: 0, seat: 0, players: ['', '', '', ''], variant: getDefaultVariant(), metadata, state, shown, earlier: [] };
}

/**
 * Call the result with the animals of everyone in the lobby whenever they change, and with none once there is a game.
 * It waits for the scene to be ready, and then draws a made-up game inside the tabletop, with the real parts.
 */
export function makeRehearsal(scene: GameScene, table: TableView, seats: Pick<Seats, 'prepare'>): (animals: readonly Coming[]) => void {
  const stage = new Group();
  stage.visible = false;
  stage.scale.setScalar(TINY);
  stage.position.y = TABLE_TOP - 0.05;
  let waiting: Coming[] = [];
  let update: ((frame: Frame) => void) | undefined;
  /** Frames since the last new thing. It is hidden after a few, as drawing it costs something. */
  let drawn = 0;
  let broken = false;
  // Later than the progress bar, which would otherwise wait for all this too.
  const quiet = makeQuiet(6);

  function setUp(): void {
    const game = dummyGame();
    const cards = makeCards(game.variant, { fronts: 2, backs: 2 }); // There is one of each, but the shaders want several.
    scene.effects.add(cards.together);
    const own = { camera: scene.camera, cards: stage, setting: scene.setting, onFrame: (step: NonNullable<typeof update>) => void (update = step) };
    makeHands(own, table).show({ game, cards });
    const pieces = makeTablePieces(game.variant, cards);
    pieces.show(game, table.layout);
    const name = makeLabel(1, true);
    name.write('A');
    stage.add(pieces.group, name.sprite);
    scene.cards.add(stage);
  }

  scene.onFrame((frame) => {
    if (!stage.visible) return false;
    if (!quiet()) return true;
    try {
      if (!update) {
        setUp();
        return true;
      }
      update(frame);
      // One in each frame, as each takes a moment to make.
      const next = waiting.shift();
      if (next) seats.prepare(next, stage);
      drawn = next ? 0 : drawn + 1;
    } catch (error) {
      console.error(error); // The game works without this, so it must not stop the picture.
      broken = true;
    }
    if (broken || drawn > 3) stage.visible = false;
    return true;
  });

  return (animals) => {
    stage.visible = animals.length > 0 && !broken;
    drawn = 0;
    waiting = [...animals];
  };
}
