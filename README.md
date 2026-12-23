# Hanabi

My version of the cooperative card game Hanabi.

## Client

The browser app is in `client/`. It needs Node 26 or later.

```sh
cd client
npm ci
npm run dev        # http://127.0.0.1:5173, this computer only
npm run typecheck
npm test
npm run build      # type-checks, then writes client/dist
```

## Server

The Rust project is in `server/`. It uses the game engine in `vendor/hanabi-live/`.

```sh
cd server
cargo test --locked -p hanabi-server -p hanabi-engine -p hanabi-protocol
```

The `-p` flags are needed because plain `cargo test` skips the engine's own tests.

This also runs a short version of the test that rebuilds saved games. To run all of it:

```sh
cargo test --locked --release --test rebuild_games
```

## Rules agreement test

The server uses hanabi-live's Rust engine, and the browser uses its TypeScript
rules. This plays random games through both and prints any variant, seed and move
where they disagree. It needs both Node and Rust.

```sh
cd client
npm run agreement              # all 2,240 games, about 7 minutes
npm run agreement -- --short   # 82 games, as CI does
```

Run all of it whenever `vendor/hanabi-live` is updated.
