# Untitled Card Party

This is a cooperative 3D card game that you play in the browser, based on the card game
Hanabi. You can see everyone's cards except your own, so you rely on clues from the other
players to know what to play.

You can play it at [cardparty.ktsiegel.com](https://cardparty.ktsiegel.com). It's free, and you
don't need an account.

![Four animals play cards on a dock at night. A finished stack sends a green firework up over the lake.](docs/images/firework.webp)

## Starting a game

Create a room and send your friends the invite link or the room code. Everyone picks an
animal and an accessory, and the host picks the scenery and which variant to play. You need
two to five people, and it works on desktop or mobile.

![Five animals with hats, goggles and earmuffs wait in the lobby, in the snow beside a ski lodge, a snowman and a campfire](docs/images/lobby.webp)

## How to play

You hold your cards facing away from you. As a group, you're trying to build a stack of
cards from 1 to 5 in each color. On your turn you can do one of these:

- Give a clue. You point out all the cards of one color or one number in someone else's
  hand. The group shares eight clues, and this uses one up.
- Discard a card. You get a clue back, but some cards only have one copy, so be careful
  what you throw away.
- Play a card. If it's the next number in its color, it goes on the stack. If it isn't, the
  fuse on the bomb gets shorter. The third mistake sets off the bomb and ends the game.

If you're playing a variant, the Rules button explains what's different.

## What's in the game

There are 63 variants, counting the standard game. Some add a rainbow suit, some have stacks
that go in reverse, and one has a hole that swallows every card you play.

You don't have to remember your clues, because your cards show what you've been told about
them. You can also write notes on your cards, look back at earlier turns, and check
what a friend knows about their own hand. If you already know what you want to do, you can
queue your move before your turn.

If you lose your connection you can come back to your seat, and anyone who shows up late can
watch until the next game.

Everyone plays as an animal. There are ten to choose from, and they can wave, sob, facepalm,
do the Macarena, and more. You can play in several places, including a lake at night, a
river, a warehouse rave and a ski lodge, and each one has its own sound.

| | |
|---|---|
| ![Animals dance around the table at a rave, with a DJ behind them](docs/images/rave.webp) | ![Animals play in the snow beside a campfire and a snowman](docs/images/ski.webp) |
| ![Animals float around the table in inner tubes on a river](docs/images/river.webp) | ![A fox, a bear, a bunny and a penguin play on the dock by lantern light](docs/images/night-lake.webp) |

Here it is on a phone:

<img src="docs/images/phone.webp" width="300" alt="A game on a phone held upright" />

## Running it yourself

You need [Node](https://nodejs.org) 26 or later and [Rust](https://rustup.rs).

```sh
git clone https://github.com/ktsiegel/untitled-card-party.git
cd untitled-card-party/client
npm ci
npm run build
cd ../server
cargo run          # http://127.0.0.1:8080
```

Then open http://127.0.0.1:8080 in your browser. If you want to try it by yourself, open a
private window and join your own room as a second player.

## How the code is organized

- `client/` is the browser app, written in TypeScript. It draws the table with
  [Three.js](https://threejs.org), using WebGPU, or WebGL 2 if the browser doesn't have
  WebGPU.
- `server/` is a Rust program that serves the site, runs the rooms over WebSockets and saves
  games in SQLite.
- `vendor/hanabi-live/` has the rules of the game, copied unchanged from
  [hanabi-live](https://github.com/Hanabi-Live/hanabi-live).
- `messages/` has example messages between the client and server. The tests on both sides
  use them.

The server runs the game and never sends you your own hidden cards, so you can't cheat by
poking around in the browser.

There's more about development, tests and hosting your own copy in
[docs/development.md](docs/development.md).

## Credits

- [Hanabi](https://boardgamegeek.com/boardgame/98778/hanabi) was designed by Antoine Bauza.
  This is an unofficial fan project. If you like it, please buy the card game.
- The rules code and some of the suit symbols come from
  [hanabi-live](https://github.com/Hanabi-Live/hanabi-live), under the
  [GPL-3.0](vendor/hanabi-live/LICENSE).
- The sounds were made with ChatGPT (GPT 6.3-Astra), and most of the code was written with
  [Claude Code](https://claude.com/claude-code) (Opus 5.6).

## License

Untitled Card Party is free software under version 3 of the [GNU General Public
License](LICENSE). You may use, change and share it, and if you share it, you must pass on
the source under the same license. It comes without any warranty. Some of the copied parts
have their own licenses, listed in [vendor/README.md](vendor/README.md).
