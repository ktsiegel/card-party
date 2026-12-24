// Runs the image as Fly.io does, on Linux with Docker: node server/tests/hosting.mjs <image>
// Two browsers play a whole game. In the middle of it, the container is replaced, and then 300
// connections ask for the site and never read it.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

const ORIGIN = 'https://example.fly.dev';
const NAME = 'hanabi-test';
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
let host;

async function start() {
  // Less than Fly.io's 256 MB, as that also has to hold Linux itself. No swap.
  const memory = ['--memory=200m', '--memory-swap=200m'];
  const settings = ['-e', `HANABI_ORIGIN=${ORIGIN}`, '-e', 'HANABI_BEHIND_FLY=true'];
  const disk = ['-v', `${NAME}:/data`];
  docker('run', '-d', '--init', '--name', NAME, ...memory, ...settings, ...disk, process.argv[2]);
  const address = '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}';
  host = docker('inspect', '-f', address, NAME);
  for (let tries = 0; !(await healthy()); tries++) {
    assert(tries < 20, 'it did not start');
    await sleep(500);
  }
}

/** As in fly.toml, a check may take 5 seconds. */
async function healthy() {
  const options = { signal: AbortSignal.timeout(5000), headers: { connection: 'close' } };
  return fetch(`http://${host}:8080/health`, options).then((answer) => answer.ok, () => false);
}

class Browser {
  messages = [];

  static async open(first) {
    const browser = new Browser();
    const headers = { origin: ORIGIN, 'fly-client-ip': '192.0.2.1' };
    browser.socket = new WebSocket(`ws://${host}:8080/socket`, { headers });
    browser.socket.onmessage = ({ data }) => browser.messages.push(JSON.parse(data));
    await new Promise((resolve, reject) => {
      browser.socket.onopen = resolve;
      browser.socket.onerror = ({ message }) => reject(new Error(message));
    });
    browser.send(first);
    browser.joined = await browser.next('joined');
    return browser;
  }

  send(message) {
    this.socket.send(JSON.stringify(message));
  }

  /** The next message of this type. Ignores the ones before it, unless they are errors. */
  async next(type) {
    for (let waited = 0; waited < 10_000; waited += 5) {
      for (let message; (message = this.messages.shift()); ) {
        assert.notEqual(message.type, 'error', JSON.stringify(message));
        if (message.type === type) return message;
      }
      await sleep(5);
    }
    assert.fail(`no ${type} came`);
  }
}

/** By seat. The server chooses the seats. */
let browsers;
let game;
/** Every event so far, as player 0 sees it. */
let events;

async function readGame() {
  const started = await Promise.all(browsers.map((browser) => browser.next('gameStarted')));
  if (started[0].seat === 1) {
    browsers.reverse();
    started.reverse();
  }
  ({ game, events } = started[0]);
}

/** Player 0 gives a clue and player 1 discards, in turn, until this turn or the end. */
async function playUntil(end) {
  for (;;) {
    const turn = events.filter(({ type }) => type === 'clue' || type === 'discard').length;
    if (turn >= end || events.some(({ type }) => type === 'gameOver')) return turn;
    const gone = events.filter(({ type }) => type === 'discard').map(({ order }) => order);
    const card = events.find(
      ({ type, playerIndex, order }) => type === 'draw' && playerIndex === 1 && !gone.includes(order),
    );
    const clue = { type: 'rank', rank: card.identity.rank };
    const action =
      turn % 2 === 0
        ? { type: 'clue', receiverIndex: 1, clue }
        : { type: 'discard', order: card.order };
    browsers[turn % 2].send({ type: 'move', game, action });
    const news = await Promise.all(browsers.map((browser) => browser.next('gameEvents')));
    events.push(...news[0].events);
  }
}

/** Opens connections that ask for the largest file and never read it. */
async function flood(count) {
  const [file] = docker('exec', NAME, 'ls', '-S', '/site/assets').split('\n');
  const { headers } = await fetch(`http://${host}:8080/assets/${file}`, { method: 'HEAD' });
  assert(headers.get('content-length') > 2 ** 20, `${file} is too small to fill a connection`);
  const open = async () => {
    const socket = net.connect({ host, port: 8080 }).pause().on('error', () => {});
    await once(socket, 'connect');
    socket.write(`GET /assets/${file} HTTP/1.1\r\nHost: x\r\n\r\n`);
    return socket;
  };
  return Promise.all(Array.from({ length: count }, open));
}

try {
  await start();
  assert.match(docker('top', NAME, '-eo', 'pid,uid,comm'), /\s1000\s+hanabi-server/);
  const ana = await Browser.open({ type: 'createRoom', name: 'Ana' });
  const ben = await Browser.open({ type: 'joinRoom', code: ana.joined.code, name: 'Ben' });
  browsers = [ana, ben];
  ana.send({ type: 'startGame' });
  await readGame();
  await playUntil(20);

  const before = events;
  docker('stop', NAME);
  docker('rm', NAME);
  await start();
  const reconnect = ({ joined }) => Browser.open({ type: 'reconnect', token: joined.token });
  browsers = await Promise.all(browsers.map(reconnect));
  await readGame();
  assert.deepEqual(events, before);
  console.log('The game is still there after a new container');

  // As many as Fly.io lets through: hard_limit in fly.toml.
  const sockets = await flood(250);
  assert(await healthy(), 'health check failed with 250 connections');
  // As many as the server takes. The next ones wait until it ends the first, after a minute.
  sockets.push(...(await flood(50)));
  await playUntil(40);
  const full = Date.now();
  while (!(await healthy())) assert(Date.now() - full < 75_000, 'not healthy again');
  console.log(`With 300, healthy again after ${Math.round((Date.now() - full) / 1000)} s`);
  for (const socket of sockets) socket.destroy();

  const turns = await playUntil(Infinity);
  assert.equal(events.find(({ type }) => type === 'gameOver').endCondition, 'normal');
  assert.equal(docker('inspect', '-f', '{{.State.OOMKilled}} {{.State.Running}}', NAME), 'false true');
  const peak = docker('exec', NAME, 'cat', '/sys/fs/cgroup/memory.peak');
  console.log(`Played all ${turns} turns, with at most ${Math.round(peak / 2 ** 20)} MB of memory`);
} finally {
  console.log(docker('logs', NAME));
  console.log(docker('inspect', '-f', 'Out of memory: {{.State.OOMKilled}}', NAME));
  docker('rm', '-f', NAME);
  docker('volume', 'rm', NAME);
}
process.exit();
