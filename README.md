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

With the dev server running, <http://127.0.0.1:5173/look.html> shows the look test: a throwaway scene for judging the art style. Add `#river` to the address for the second setting. Click or press space to launch a firework, and press F to hide or show the frame rate.

## Server

The Rust project is in `server/`. It uses the game engine in `vendor/hanabi-live/`.

```sh
cd server
cargo test --locked -p hanabi-server -p hanabi-engine -p hanabi-protocol
```

The `-p` flags are needed because plain `cargo test` skips the engine's own tests.

## Rules agreement test

The server uses hanabi-live's Rust engine, and the browser uses its TypeScript
rules. This plays random games through both and prints any variant, seed and move
where they disagree. It needs both Node and Rust, and takes about 7 minutes.

```sh
cd client
npm run agreement
```

CI doesn't run it. Run it whenever `vendor/hanabi-live` is updated.
