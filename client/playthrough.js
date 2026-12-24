// Plays a full game of every variant that players can choose, with a real browser page for each player and a real
// server, and prints whatever goes wrong. It plays as someone who sees every hand: most games end with a high score, and every fifth with the bomb.
// In each, it gives every clue the variant has that it gets the chance to, plays a wrong card, and restarts the server once.
//
//   npm run playthrough                      all of them
//   npm run playthrough -- r-y-g-b-p_duck    only these recipes
//   npm run playthrough -- --players 5       with more than two players
//   npm run playthrough -- --size 852x343    in windows of another size, here a phone held sideways
//
// Pictures go to client/build/playthrough/. It needs Playwright, which is not among the packages: see README.md.

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';

// Unlike `import`, this also finds a Playwright that is installed for the whole computer.
const { chromium } = createRequire(import.meta.url)('playwright');

const { values: options, positionals: asked } = parseArgs({
  options: { players: { type: 'string', default: '2' }, size: { type: 'string', default: '1280x800' } },
  allowPositionals: true,
});
const NAMES = ['Ann', 'Ben', 'Cat', 'Dan', 'Eve'].slice(0, Number(options.players));
if (NAMES.length < 2 || NAMES.length !== Number(options.players)) throw new Error('--players takes 2 to 5');
/** For the names of the pictures. */
const KIND = `${NAMES.length}-players-${options.size}`;
const [width, height] = options.size.split('x').map(Number);
/** Games at the same time, for a computer with four processors. */
const AT_ONCE = Math.floor(8 / NAMES.length);
const FIRST_PORT = 8300;
/** Milliseconds between moves, and until nothing moves any more. */
const [PACE, STILL] = [700, 5000];
/** A move that hasn't reached all pages after this many milliseconds is lost. */
const TIMEOUT = 60_000;

const here = import.meta.dirname;
const pictures = join(here, 'build/playthrough');
mkdirSync(pictures, { recursive: true });

// Vite finds and compiles the rules just as it does for the browser.
const vite = await createServer({
  root: here,
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const rules = await vite.ssrLoadModule('@hanabi-live/game');
const { VARIANT_GROUPS } = await vite.ssrLoadModule('/src/variants.ts');
const { cluesFor } = await vite.ssrLoadModule('/src/giving.ts');

const all = VARIANT_GROUPS.flatMap(({ variants }) => variants);
const chosen = all.map((variant, i) => ({ ...variant, i })).filter(({ recipe }) => asked.length === 0 || asked.includes(recipe));
const waiting = [...chosen];
let failed = 0;
await Promise.all(Array.from({ length: Math.min(AT_ONCE, chosen.length) }, (_, worker) => playSome(`127.0.0.1:${FIRST_PORT + worker}`)));
await vite.close();
console.log(`${chosen.length - failed} of ${chosen.length} variants finished correctly`);
process.exitCode = failed > 0 || chosen.length === 0 ? 1 : 0;

/** One game after another, in the same pages, as starting the picture takes longest. */
async function playSome(address) {
  const saves = mkdtempSync(join(tmpdir(), 'hanabi-'));
  let problems = [];
  const startServer = async () => {
    const env = { HANABI_ADDRESS: address, HANABI_SITE: join(here, 'dist'), HANABI_SAVES: join(saves, 'games.db') };
    const server = spawn(join(here, '../server/target/release/hanabi-server'), { env, stdio: ['ignore', 'ignore', 'pipe'] });
    await new Promise((resolve, reject) => {
      createInterface({ input: server.stderr }).on('line', (line) => {
        if (line.startsWith('Listening on')) return resolve();
        problems.push(`the server said: ${line}`);
        reject(new Error(line)); // Changes nothing once it is listening.
      });
      server.once('error', reject);
    });
    return server;
  };
  const stop = (server) =>
    new Promise((resolve) => {
      if (server.exitCode !== null || server.signalCode !== null) return resolve();
      server.once('exit', resolve).kill();
    });
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let server = await startServer();
  let pages;
  for (let next = waiting.shift(); next; next = waiting.shift()) {
    const started = performance.now();
    const log = { summary: 'no game' };
    problems = [];
    try {
      pages ??= await Promise.all(NAMES.map((player) => openPage(browser, player, address, (problem) => problems.push(problem))));
      const restart = async () => {
        await stop(server);
        server = await startServer();
      };
      await playGame(pages, next, problems, log, restart);
    } catch (error) {
      problems.push(`stopped: ${error.stack.split('\n').slice(0, 6).join('\n    ')}`);
      await pages?.[0].page.screenshot({ path: join(pictures, `${next.recipe}-${KIND}-failed.png`) }).catch(() => {});
      for (const { page } of pages ?? []) await page.context().close();
      pages = undefined;
    }
    if (problems.length > 0) failed++;
    const seconds = Math.round((performance.now() - started) / 1000);
    console.log([`${problems.length ? 'FAILED' : 'ok'} ${next.recipe} (${next.name}): ${log.summary}, ${seconds} s`, ...problems].join('\n  '));
  }
  await browser.close();
  await stop(server);
  rmSync(saves, { recursive: true });
}

async function openPage(browser, player, address, report) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  page.setDefaultTimeout(TIMEOUT);
  page.on('pageerror', (error) => report(`${player}'s page: ${error.message}`));
  page.on('console', (message) => {
    // The page tries again while the server is away.
    if (message.type() === 'error' && !message.text().includes('ERR_CONNECTION_REFUSED')) report(`${player}'s console: ${message.text()}`);
  });
  /** What the server sent about the game: how it began, and then the events of each move. */
  const received = { start: undefined, moves: [], again: undefined };
  page.on('websocket', (socket) =>
    socket.on('framereceived', ({ payload }) => {
      const message = JSON.parse(payload);
      if (message.type === 'error') report(`the server refused ${player}: ${message.code}`);
      if (message.type === 'gameStarted') received.start ? (received.again = message) : (received.start = message);
      if (message.type === 'gameEvents') received.moves.push(message.events);
    }),
  );
  // Without a graphics chip, drawing takes far longer than all the rest. So it only draws while loading, as
  // the wood is drawn just once, and for the pictures.
  await page.addInitScript(() => {
    window.drawing = true;
    window.framesDrawn = 0;
    const count = () => requestAnimationFrame(count, window.framesDrawn++);
    count();
    const context = WebGL2RenderingContext.prototype;
    for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'clear', 'clearBufferfv', 'clearBufferiv', 'clearBufferuiv', 'clearBufferfi', 'blitFramebuffer']) {
      const draw = context[name];
      context[name] = function (...values) {
        if (window.drawing) draw.apply(this, values);
      };
    }
  });
  await page.goto(`http://${address}`);
  await page.waitForSelector('#loading', { state: 'hidden', timeout: 4 * TIMEOUT });
  await page.evaluate(() => (window.drawing = false));
  return { page, player, received, seat: 0 };
}

async function playGame(pages, { recipe, name, i }, problems, log, restart) {
  for (const { received } of pages) Object.assign(received, { start: undefined, moves: [], again: undefined });
  const [{ page: host }, ...guests] = pages;
  await host.fill('#name', NAMES[0]);
  await host.click('#create', { force: true });
  await host.waitForSelector('#lobby:not([hidden])');
  const code = await host.textContent('#lobby h1 b');
  for (const { page, player } of guests) {
    await page.fill('#name', player);
    await page.fill('#code', code);
    await page.click('#join', { force: true });
    await page.waitForSelector('#lobby:not([hidden])');
  }
  await host.click('#variant');
  await host.locator('#variant-list button').filter({ has: host.getByText(name, { exact: true }) }).click();
  for (const { page } of guests) await page.waitForFunction((name) => document.querySelector('#variant b').textContent === name, name);
  await host.click('#begin:not([aria-disabled=true])');
  for (const each of pages) {
    await until(() => each.received.start, 'the start of the game');
    each.seat = each.received.start.seat;
  }
  const bySeat = pages.toSorted((a, b) => a.seat - b.seat);
  const game = makeModel(bySeat);
  const expect = (what, actual, expected) => {
    if (actual !== expected) problems.push(`turn ${game.turns}: ${what} is ${JSON.stringify(actual)}, not ${JSON.stringify(expected)}`);
  };
  const player = makePlayer(game, i);
  for (const { page } of bySeat) {
    await page.waitForSelector('#how:not([hidden])');
    expect('the name on the Rules button', await page.textContent('#how small'), name);
  }
  let pictured = false;
  while (!game.over) {
    if (game.turns > 150) throw new Error('The game never ends.');
    const move = player.next();
    const { page } = bySeat[game.current];
    await (move.type === 'clue' ? giveClue(page, move, game, expect) : pressCard(page, move, game, expect));
    game.turns++;
    for (const each of bySeat) await until(() => each.received.moves.length === game.turns, `move ${game.turns}, ${JSON.stringify(move)}`);
    const [event] = bySeat[game.current].received.moves.at(-1);
    if (move.type === 'clue') {
      const { clue, touched } = game.choices(move.receiver)[move.choice];
      expect('the number of cards that the panel said the clue touches', move.said, touched.length);
      expect('the cards that the clue touched', `${event.orders}`, `${touched}`);
      const value = ({ type, color, rank }) => `${type} ${color ?? rank}`;
      const { duck, cowAndPig } = game.variant; // Even the giver isn't told again there.
      if (!duck && !cowAndPig) expect('the clue', value(event.clue), value(clue));
    } else {
      expect('the card', event.order, move.order);
      expect('what happened to the card', event.type, move.becomes);
    }
    const { strikes } = game;
    game.apply(bySeat.map(({ received }) => received.moves.at(-1)));
    for (const { page, seat } of bySeat) {
      const now = await page.waitForFunction((turns) => {
        const rows = document.querySelectorAll('#turns li').length;
        return rows === turns && { left: document.querySelector('#clues-left b').textContent, note: document.querySelector('#giving p').textContent, over: document.querySelector('#giving').hidden, cards: document.querySelectorAll('#hand button').length };
      }, game.turns).then((handle) => handle.jsonValue());
      expect('clues left', now.left, `${game.clues}`);
      expect('the panel for clues hidden', now.over, game.over);
      expect('cards in hand', now.cards, game.hands[seat].length);
      if (!game.over && game.current !== seat) expect('whose turn', now.note, `${bySeat[game.current].player}’s turn`);
    }
    // A wrong card waits for the bomb before it goes to the discards. A third strike in that time would take it along.
    await bySeat[0].page.waitForTimeout(game.strikes > strikes ? STILL : PACE);
    if (game.turns === 12) await comeBack(bySeat, restart, expect);
    // On the page of someone who just got a clue.
    if (!pictured && move.type === 'clue' && game.score >= game.variant.maxScore * 0.4) {
      pictured = true;
      await picture(bySeat[move.receiver].page, `${recipe}-${KIND}-middle`);
    }
  }
  log.summary = `${game.turns} turns, ${game.strikes} strikes, ${game.score} of ${game.variant.maxScore}, ${game.ending}, clues never given: ${player.missing().join(' ') || 'none'}${pictured ? '' : ', no picture of the middle'}`;
  for (const { page } of bySeat) {
    const blown = game.strikes === 3;
    expect('a bomb that blew up', blown, player.reckless);
    // Nothing is shown over the picture after the bomb.
    await page.waitForSelector(blown ? '#leave:not([hidden])' : '#ending[open]', { timeout: 2 * TIMEOUT });
    expect('the ending shown', await page.locator('#ending').evaluate((dialog) => dialog.open), !blown);
    const [how, score] = await page.evaluate(() => [...document.querySelectorAll('#ending h2, #ending p')].map((part) => part.textContent));
    const points = game.variant.throwItInAHole ? `Up to ${Math.min(game.score + game.strikes, game.variant.maxScore)}` : `${game.score}`;
    if (!blown) expect('the score', score, `${points} of ${game.variant.suits.length * 5}`);
    const perfect = game.score === game.variant.maxScore && !game.variant.throwItInAHole;
    if (perfect) expect('the ending', how, 'A perfect score');
    else if (!blown) expect('the ending', ['The deck ran out', 'No more points were possible'].includes(how) && how, how);
    // The third wrong card isn't among them: it blows up with the table.
    const discards = await page.getAttribute('#discards', 'aria-label');
    expect('the number of discards', discards.replace(/^Discards: |none/g, '').split(', ').filter(Boolean).length, blown && !game.variant.throwItInAHole ? game.discarded - 1 : game.discarded);
  }
  await picture(bySeat[0].page, `${recipe}-${KIND}-end`);
  for (const { page } of bySeat) {
    await page.click(game.strikes === 3 ? '#leave' : '#ending button', { force: true });
    await page.waitForSelector('#start:not([hidden]) #enter:not([hidden])');
  }
}

/** Uses the panel, and returns once the server must have it. */
async function giveClue(page, move, game, expect) {
  await page.waitForFunction(() => !document.querySelector('#giving details').hidden);
  // The panel has the others clockwise from the giver. A single one is already picked.
  const place = (move.receiver - game.current - 1 + NAMES.length) % NAMES.length;
  if (NAMES.length > 2) await page.locator('#giving .people input').nth(place).check({ force: true });
  await page.locator('#giving .options input').nth(move.choice).check({ force: true });
  move.said = await page.evaluate(() => {
    const text = document.querySelector('#giving p').textContent;
    return text === 'Touches no cards in this variant' ? 0 : Number(text.match(/^Touches (\d+) of /)?.[1]);
  });
  expect('the button for giving a clue disabled', await page.locator('#giving form button').isDisabled(), false);
  await page.click('#giving form button', { force: true });
}

/** Plays or discards with the buttons that a keyboard reaches. `type` is the button: for an orange card, `makePlayer` has swapped them. */
async function pressCard(page, { type, order }, game, expect) {
  const slot = game.hands[game.current].indexOf(order);
  await page.evaluate((slot) => document.querySelectorAll('#hand button')[slot].click(), slot);
  await page.waitForSelector('#card-actions:not([hidden])');
  const { note, full } = await page.evaluate(() => ({
    note: document.querySelector('#swapped').textContent,
    full: document.querySelectorAll('#card-actions button')[1].getAttribute('aria-disabled') === 'true',
  }));
  expect('the line about orange cards', note, game.variant.hasInverted ? 'Swapped for orange cards' : '');
  expect('Discard blocked', full, game.clues === 8 && !game.variant.hasInverted);
  await page.waitForTimeout(250); // Sooner, the press doesn't count.
  await page.locator('#card-actions button').nth(type === 'play' ? 0 : 1).click({ force: true });
}

/** Stops the server and starts it again. All players must come back to the same game, which their pages then build anew. */
async function comeBack(bySeat, restart, expect) {
  const read = (page) =>
    page.evaluate(() =>
      Object.fromEntries(
        ['#discards', '#clues ol', '#turns ol', '#clues-left', '#giving p', '#hand'].map((id) => {
          const part = document.querySelector(id);
          return [id, `${part.getAttribute('aria-label') ?? ''} ${part.textContent}`];
        }),
      ),
    );
  await bySeat[0].page.waitForTimeout(STILL);
  const before = await Promise.all(bySeat.map(({ page }) => read(page)));
  await restart();
  for (const [seat, { page, player, received }] of bySeat.entries()) {
    await until(() => received.again, `${player} to come back`);
    await frames(page, 5);
    const after = await read(page);
    for (const [id, text] of Object.entries(before[seat])) expect(`${id} on ${player}'s page after coming back`, after[id], text);
  }
}

async function picture(page, name) {
  await page.waitForTimeout(STILL);
  await page.evaluate(() => (window.drawing = true));
  await frames(page, 6); // The reflections take turns, and are all redrawn by then.
  await page.screenshot({ path: join(pictures, `${name}.png`), timeout: 2 * TIMEOUT });
  await page.evaluate(() => (window.drawing = false));
}

async function frames(page, count) {
  const start = await page.evaluate(() => window.framesDrawn);
  await page.waitForFunction((end) => window.framesDrawn >= end, start + count, { timeout: 2 * TIMEOUT });
}

async function until(test, what) {
  const end = performance.now() + TIMEOUT;
  while (!test()) {
    if (performance.now() > end) throw new Error(`Waited too long for ${what}.`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** The whole game, from what all players were sent. Together they see every card. */
function makeModel(bySeat) {
  const { start } = bySeat[0].received;
  const variant = rules.addVariant(rules.variantRulesSchema.parse(start.variant));
  const metadata = { ...rules.getDefaultMetadata(NAMES.length, variant.recipe), ourPlayerIndex: undefined };
  let state = rules.getInitialGameState(metadata);
  /** What each card is. */
  const cards = {};
  const game = {
    variant, cards, turns: 0, current: 0, clues: 8, score: 0, strikes: 0, discarded: 0, over: false, ending: '',
    hands: NAMES.map(() => []),
    /** The ranks on each suit's stack, in the order they were played. */
    stacks: variant.suits.map(() => []),
    /** Ranks that fit on a suit's stack now. */
    next: (suit) =>
      variant.throwItInAHole
        ? [game.stacks[suit].length + 1]
        : rules.getNextPlayableRanks(suit, state.playStacks[suit], state.playStackDirections[suit], state.playStackStarts, variant, state.deck),
    choices: (receiver) => cluesFor({ state, shown: cards, variant }, receiver),
    apply(views) {
      const [events] = views;
      for (const [i, event] of events.entries()) {
        const { type, order, playerIndex } = event;
        for (const view of views) if (view[i].identity) cards[order] = view[i].identity;
        const known = type === 'draw' || type === 'play' || type === 'discard' || type === 'misplay' ? { ...event, identity: cards[order] } : type === 'clue' ? views[playerIndex][i] : event;
        if (type === 'draw') game.hands[playerIndex].push(order);
        if (type === 'play' || type === 'discard' || type === 'misplay') game.hands[playerIndex] = game.hands[playerIndex].filter((other) => other !== order);
        if (type === 'play') {
          const { suitIndex, rank } = cards[order];
          // "Throw It in a Hole" calls every play one.
          if (game.next(suitIndex).includes(rank)) {
            game.stacks[suitIndex].push(rank);
            game.score++;
          } else game.strikes++;
        }
        if (type === 'misplay') [game.strikes, game.discarded] = [game.strikes + 1, game.discarded + 1];
        if (type === 'discard') game.discarded++;
        if (type === 'gameOver') [game.over, game.ending] = [true, event.endCondition];
        state = rules.gameReducer(state, rules.toGameAction(rules.gameEventSchema.parse(known)), 'spectator', metadata);
      }
      game.clues = state.clueTokens;
      game.current = state.turn.currentPlayerIndex ?? game.current;
    },
  };
  game.apply(bySeat.map(({ received }) => received.start.events));
  return game;
}

/** Decides the moves. It sees every hand, but not the deck. */
function makePlayer(game, i) {
  const { variant } = game;
  /** Plays wrong cards from 60% of the points on. */
  const reckless = i % 5 === 3;
  const total = variant.clueColors.length + variant.clueRanks.length;
  const given = new Set();
  const held = () => game.hands.flat().map((order) => game.cards[order]);
  const same = (a, b) => a.suitIndex === b.suitIndex && a.rank === b.rank;
  const fits = ({ suitIndex, rank }) => game.next(suitIndex).includes(rank);
  const played = ({ suitIndex, rank }) => game.stacks[suitIndex].includes(rank);
  /** The button for playing or discarding a card, as an orange card swaps the two, and what must become of it. */
  const press = (order, type) => {
    const { suitIndex, rank } = game.cards[order];
    // "Throw It in a Hole" calls every play one.
    const becomes = type === 'play' && !variant.throwItInAHole && !fits(game.cards[order]) ? 'misplay' : type;
    const swapped = rules.isCardInverted(variant, suitIndex, rank);
    return { type: swapped ? { play: 'discard', discard: 'play' }[type] : type, order, becomes };
  };
  /** How much losing a card hurts. */
  const worth = (card) =>
    played(card) ? 0
    : held().filter((other) => same(card, other)).length > 1 ? 1
    : 10 - Math.abs(card.rank - (game.stacks[card.suitIndex].at(-1) ?? 0));

  return {
    reckless,
    missing: () => Array.from({ length: total }, (_, choice) => choice).filter((choice) => !given.has(choice)).map((choice) => variant.clueColors[choice]?.name ?? variant.clueRanks[choice - variant.clueColors.length]),
    next() {
      const hand = game.hands[game.current];
      const cheap = hand.toSorted((a, b) => worth(game.cards[a]) - worth(game.cards[b]));
      const wrong = cheap.find((order) => !fits(game.cards[order]));
      const late = game.score >= variant.maxScore * 0.6;
      if (wrong !== undefined && ((game.strikes === 0 && game.turns >= 6) || (reckless && late))) return press(wrong, 'play');

      const clue = () => {
        if (game.clues < 1) return undefined;
        const others = NAMES.map((_, seat) => seat).filter((seat) => seat !== game.current);
        const allowed = others.flatMap((receiver) => game.choices(receiver).flatMap(({ allowed }, choice) => (allowed ? { receiver, choice } : [])));
        const fresh = allowed.find(({ choice }) => !given.has(choice));
        return { ...(fresh ?? allowed[game.turns % allowed.length]), new: !!fresh };
      };
      const possible = clue();
      const give = () => {
        given.add(possible.choice);
        return { type: 'clue', receiver: possible.receiver, choice: possible.choice };
      };
      if (possible?.new && game.clues > 3) return give();
      const ready = hand.filter((order) => fits(game.cards[order]));
      if (ready.length > 0) return press(ready.toSorted((a, b) => game.cards[a].rank - game.cards[b].rank)[0], 'play');
      const useless = worth(game.cards[cheap[0]]) <= 1;
      if (possible?.choice !== undefined && (game.clues === 8 || (!useless && game.clues > 0) || game.clues > 5)) return give();
      return press(cheap[0], 'discard');
    },
  };
}
