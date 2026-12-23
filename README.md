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
