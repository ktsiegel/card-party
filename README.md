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

To run it, build the client first. The server then has the whole site.

```sh
cd server
cargo run          # http://127.0.0.1:8080, this computer only
```

Open exactly that address: the server refuses connections from pages of any
other. To use it with `npm run dev` instead, name that page's address:

```sh
HANABI_ORIGIN=http://127.0.0.1:5173 cargo run
```

Its settings are at the top of `server/src/main.rs`.

The `-p` flags in the tests are needed because plain `cargo test` skips the engine's own tests.

## Rules agreement test

The server uses hanabi-live's Rust engine, and the browser uses its TypeScript
rules. This plays random games through both and prints any variant, seed and move
where they disagree. It needs both Node and Rust, and takes about 7 minutes.

```sh
cd client
npm run agreement
```

CI doesn't run it. Run it whenever `vendor/hanabi-live` is updated.
