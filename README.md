# Hanabi

**A 3D table for the cooperative card game Hanabi, for you and your friends in the browser.**
Everyone can see your cards except you. Trade clues, trust each other, and build
five fireworks before the bomb goes off.

**[Play it now](https://hanabi.ktsiegel.com)**: free, with no account and nothing to install.

![Four animals play Hanabi on a dock at night. A finished stack sends a green firework up over the lake.](docs/images/firework.webp)

## Start a game

1. Create a room, and send your friends the invite link or the room code.
2. Pick an animal and an accessory. The host picks the scenery and the variant.
3. Start. Two to five people can play, on computers and phones.

![Five animals with hats wait in the lobby, in the middle of a rave](docs/images/lobby.webp)

## New to Hanabi?

You hold your cards facing away from you, so you see every hand but your own. Together,
you build a stack from 1 to 5 in each color. On your turn, do one of three things:

- **Give a clue.** Point out every card of one color or one number in a friend's hand. This
  uses up one of your eight shared clues.
- **Discard a card.** This wins back a clue, but some cards have no second copy.
- **Play a card.** If it is the next one on its stack, it stays there. If not, the bomb's
  fuse gets shorter, and the third mistake sets it off.

A perfect game ends with every stack complete. The Rules button explains each variant.

## What's in it

- **63 variants**, from the standard game to rainbow suits, reversed stacks and a hole that
  swallows every card you play.
- **Help with remembering, not with thinking.** Your cards show what the clues so far have
  told you. You can also write notes on them, look back at any earlier turn, and see what a
  friend knows about their own hand.
- **Animals with feelings.** Ten of them wave, sob, facepalm and do the Macarena.
- **Places to play**, each with its own sound: a lake at night, a river, a warehouse rave
  and a ski lodge.
- **Room for real life.** Drop out and come back to your seat, queue your next move, or join
  late and watch until the next game.

| | |
|---|---|
| ![Animals dance around the table at a rave, with a DJ behind them](docs/images/rave.webp) | ![Animals play in the snow beside a campfire and a snowman](docs/images/ski.webp) |
| ![Animals float around the table in inner tubes on a river](docs/images/river.webp) | ![A fox, a bear, a bunny and a penguin play on the dock by lantern light](docs/images/night-lake.webp) |

On a phone, it's the same game:

<img src="docs/images/phone.webp" width="300" alt="A game on a phone held upright" />

## Run it yourself

You need [Node](https://nodejs.org) 26 or later and [Rust](https://rustup.rs).

```sh
git clone https://github.com/ktsiegel/hanabi.git
cd hanabi/client
npm ci
npm run build
cd ../server
cargo run          # http://127.0.0.1:8080
```

Open exactly that address. To try it alone, join your own room from a private window.

## How it works

| Folder | What it has |
|---|---|
| `client/` | The browser app, in TypeScript. [Three.js](https://threejs.org) draws the table with WebGPU, or with WebGL 2 where that is missing. |
| `server/` | One Rust program that serves the site, runs the rooms over WebSockets and saves games in SQLite. |
| `vendor/hanabi-live/` | The rules of the game, copied unchanged from [hanabi-live](https://github.com/Hanabi-Live/hanabi-live). |
| `messages/` | Examples of the messages between the two, which the tests on both sides check. |

The server decides everything and never sends you your own hidden cards, so a changed
browser can't peek at them.

[Working on Hanabi](docs/development.md) covers development, tests and hosting your own copy.

## Credits

- [Hanabi](https://boardgamegeek.com/boardgame/98778/hanabi) was designed by Antoine Bauza.
  This is an unofficial fan project. If you like it, buy the card game.
- The rules code and some of the suit symbols come from
  [hanabi-live](https://github.com/Hanabi-Live/hanabi-live), under the
  [GPL-3.0](vendor/hanabi-live/LICENSE).
- The sounds were made with ChatGPT (GPT 6.3-Astra), and most of the code was written with
  [Claude Code](https://claude.com/claude-code) (Opus 5.6).

## License

Copyright (C) 2026 Katie Siegel. Hanabi is free software under version 3 of the
[GNU General Public License](LICENSE). You may use, change and share it, and if you share
it, you must pass on the source under the same license. It comes without any warranty.
Some of the copied parts have their own licenses, listed in
[vendor/README.md](vendor/README.md).
