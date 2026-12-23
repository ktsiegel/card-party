// Checks that the TypeScript rules agree with the server's Rust engine. The engine plays random
// games (server/examples/agreement_games.rs). For each player, this feeds the events that the player
// is sent to the TypeScript rules, and compares the two after every move. It also does so for a view
// with nothing hidden. It prints every disagreement, and fails if there are any.
//
//   npm run agreement              1,000 standard and rainbow games, and 20 of each curated variant
//   npm run agreement -- --short   a few games of each

import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { isDeepStrictEqual } from 'node:util';
import { createServer } from 'vite';

const CURATED_VARIANTS = 62;
const [mainGames, curatedGames] = process.argv.includes('--short') ? [10, 1] : [500, 20];

const cwd = new URL('../server/', import.meta.url);
const cargo = ['--locked', '--release', '--example', 'agreement_games'];
execFileSync('cargo', ['build', ...cargo], { cwd, stdio: 'inherit' });
const engine = spawn('cargo', ['run', '--quiet', ...cargo, '--', `${mainGames}`, `${curatedGames}`], {
  cwd,
  stdio: ['ignore', 'pipe', 'inherit'],
});
const engineExit = new Promise((resolve) => engine.once('close', resolve));

// Vite finds and compiles the rules just as it does for the browser.
const vite = await createServer({
  root: import.meta.dirname,
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const rules = await vite.ssrLoadModule('@hanabi-live/game');

let [games, moves, comparisons, disagreements] = [0, 0, 0, 0];
const playerCounts = {};
const endings = {};
for await (const line of createInterface({ input: engine.stdout })) {
  const game = JSON.parse(line);
  games++;
  moves += game.moves.length - 1;
  for (let view = 0; view <= game.numPlayers; view++) {
    const { move, differences } = checkView(game, view);
    comparisons += move + 1;
    if (differences.length > 0) {
      disagreements++;
      const viewer = view === game.numPlayers ? 'everything' : `player ${view}`;
      console.log(`DISAGREE variant=${game.recipe} seed=${game.seed} move=${move} view=${viewer}`);
      console.log(differences.map((difference) => `  ${difference}`).join('\n'));
    }
  }
  const { ending, score, turn, endTurn } = game.moves.at(-1).state;
  let how = ending;
  if (score === game.moves[0].state.maxScore) {
    how = 'perfect score';
  } else if (ending === 'normal') {
    how = turn === endTurn ? 'last turn' : 'nothing left to play';
  }
  endings[how] = (endings[how] ?? 0) + 1;
  playerCounts[game.numPlayers] = (playerCounts[game.numPlayers] ?? 0) + 1;
}
await vite.close();

console.log(`${games} games, ${moves} moves, ${comparisons} comparisons, ${disagreements} views disagree`);
console.log('Games by number of players:', playerCounts);
console.log('Games by ending:', endings);
// A run that stopped early or skipped games must not pass.
const expectedGames = 2 * mainGames + CURATED_VARIANTS * curatedGames;
const complete = (await engineExit) === 0 && games === expectedGames;
if (!complete) {
  console.log(`FAILED: expected ${expectedGames} games`);
}
process.exitCode = complete && disagreements === 0 ? 0 : 1;

/** Replays one view of a game. Stops at the first move with a difference: later ones follow from it. */
function checkView(game, view) {
  const seesEverything = view === game.numPlayers;
  const perspective = seesEverything ? 'spectator' : 'seat';
  const variant = rules.addVariant(rules.variantRulesSchema.parse(game.rules));
  const metadata = {
    ...rules.getDefaultMetadata(game.numPlayers, game.recipe),
    ourPlayerIndex: seesEverything ? undefined : view,
  };

  let state = rules.getInitialGameState(metadata);
  for (const [move, { events, state: engine }] of game.moves.entries()) {
    const differences = [];
    const compare = (name, engineValue, clientValue) => {
      if (!isDeepStrictEqual(engineValue, clientValue)) {
        const [rust, typescript] = [engineValue, clientValue].map((value) => JSON.stringify(value));
        differences.push(`${name}: Rust ${rust}, TypeScript ${typescript}`);
      }
    };
    try {
      let predictedEnding = null;
      for (const json of events[view]) {
        const event = rules.gameEventSchema.parse(json);
        if (event.type === 'draw' && event.playerIndex === view && event.identity !== undefined) {
          differences.push(`card ${event.order}: shown to its own player`);
        }
        if (event.type === 'turn') {
          // The TypeScript rules count turns themselves, and ignore this event.
          compare('turn event', event.turn, state.turn.turnNum);
          continue;
        }
        if (event.type === 'gameOver') {
          predictedEnding = rules.getGameOver(state, metadata)?.endCondition ?? null;
        }
        state = rules.gameReducer(state, rules.toGameAction(event), perspective, metadata);
      }
      if (engine.ending === null) {
        predictedEnding = rules.getGameOver(state, metadata)?.endCondition ?? null;
      }
      compareStates(variant, game, engine, state, predictedEnding, view, compare);
    } catch (error) {
      differences.push(`TypeScript failed: ${error.stack}`);
    }
    if (differences.length > 0) {
      return { move, differences };
    }
  }
  return { move: game.moves.length - 1, differences: [] };
}

function compareStates(variant, game, engine, state, predictedEnding, view, compare) {
  const seesEverything = view === game.numPlayers;
  // In Throw It in a Hole, players aren't told whether a play worked. Their screen counts each play
  // as a point, and shows no strikes or stacks.
  const playsHidden = variant.throwItInAHole && !seesEverything;
  const sorted = (orders) => orders.flat().toSorted((a, b) => a - b);
  /** The cards by suit, in the order they were drawn. */
  const bySuit = (orders) =>
    variant.suits.map((_, suit) => orders.filter((order) => game.deck[order][0] === suit));

  compare('turn', engine.turn, state.turn.turnNum);
  compare('current player', engine.currentPlayer, state.turn.currentPlayerIndex ?? null);
  compare('last turn', engine.endTurn, state.turn.endTurnNum ?? null);
  compare('clue tokens', engine.clueTokens, state.clueTokens);
  compare('cards left', engine.cardsLeft, state.cardsRemainingInTheDeck);
  compare('hands', engine.hands, state.hands);

  if (playsHidden) {
    const failedGame = engine.ending !== null && engine.ending !== 'normal';
    compare('score', failedGame ? 0 : engine.score + engine.strikes, state.score);
    compare('strikes', 0, state.strikes.length);
    compare('hole', sorted([engine.played, engine.misplayed]), sorted([state.hole]));
    compare('play stacks', bySuit([]), state.playStacks);
    compare(
      'discards',
      bySuit(engine.discarded),
      state.discardStacks.map((stack) => sorted([stack])),
    );
  } else {
    compare('score', engine.score, state.score);
    compare('strikes', engine.misplayed, sorted([state.strikes.map((strike) => strike.order)]));
    compare('strike count', engine.strikes, state.strikes.length);
    compare(
      'play stacks',
      bySuit(engine.played),
      state.playStacks.map((stack) => sorted([stack])),
    );
    compare(
      'discards',
      bySuit(sorted([engine.discarded, engine.misplayed])),
      state.discardStacks.map((stack) => sorted([stack])),
    );
    compare('best possible score', engine.maxScore, state.stats.maxScore);
    compare(
      'stack starts',
      engine.stackStarts,
      state.playStackStarts.map((rank) => rank ?? null),
    );
    // The engine calls a stack that can only go up "Undecided" until it's finished, and the
    // TypeScript rules call it "Up". Only the variants with other directions use this.
    const upOnly = !rules.hasReversedSuits(variant);
    const directions = engine.directions.map((direction) =>
      upOnly && direction === 'Undecided' ? 'Up' : direction,
    );
    compare('stack directions', directions, state.playStackDirections);
    const playable = variant.suits.flatMap((_, suit) => {
      const { playStacks, playStackDirections, playStackStarts, deck } = state;
      const next = rules.getNextPlayableRanks(
        suit,
        playStacks[suit],
        playStackDirections[suit],
        playStackStarts,
        variant,
        deck,
      );
      return variant.ranks.filter((rank) => next.includes(rank)).map((rank) => [suit, rank]);
    });
    compare('playable cards', engine.playable, playable);
  }

  // What the TypeScript rules work out about each card must allow for what the card really is.
  for (const { order, suitIndex, rank, possibleCards, possibleCardsForEmpathy } of state.deck) {
    const [realSuit, realRank] = game.deck[order];
    compare(`card ${order}`, [realSuit, realRank], [suitIndex ?? realSuit, rank ?? realRank]);
    for (const [name, possible] of Object.entries({ possibleCards, possibleCardsForEmpathy })) {
      compare(`card ${order} is in ${name}`, true, rules.canCardPossiblyBe(possible, realSuit, realRank));
    }
  }

  // Only a view with every card can tell for sure when a game must end early.
  if (seesEverything) {
    compare('ending', engine.ending, predictedEnding);
  }
  // The current player sees every card that they can give a clue about.
  if (engine.ending === null && (seesEverything || view === engine.currentPlayer)) {
    compare('legal moves', engine.legalMoves, legalMoves(variant, state, engine.currentPlayer));
  }
}

/** The moves that the current player may make, and the cards that each clue touches. */
function legalMoves(variant, state, player) {
  const moves = [];
  for (const order of state.hands[player]) {
    moves.push({ action: { type: 'play', order }, touched: [] });
    if (rules.isDiscardAllowed(state.clueTokens, variant)) {
      moves.push({ action: { type: 'discard', order }, touched: [] });
    }
  }
  if (state.clueTokens < rules.getClueCost(variant)) {
    return moves;
  }
  const clues = [...variant.clueColors.map(rules.newColorClue), ...variant.clueRanks.map(rules.newRankClue)];
  for (const [receiverIndex, hand] of state.hands.entries()) {
    for (const clue of clues) {
      const cards = hand.map((order) => state.deck[order]);
      const matches = cards.some((card) => rules.doesCardMatchClue(variant, clue, card.suitIndex, card.rank));
      if (receiverIndex !== player && matches) {
        const touched = cards.filter((card) =>
          rules.isCardTouchedByClue(variant, clue, card.suitIndex, card.rank),
        );
        const action = { type: 'clue', receiverIndex, clue: rules.clueToMsgClue(clue, variant) };
        moves.push({ action, touched: touched.map((card) => card.order) });
      }
    }
  }
  return moves;
}
