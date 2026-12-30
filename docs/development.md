# Working on Untitled Card Party

How to build, test and host the game. The [README](../README.md) says what it is. Every
command block starts in the root of the repository.

## Before every merge

GitHub runs no checks. Merge the latest `main` into the branch,
and run this:

```sh
./check.sh
```

After a change to `Dockerfile`, or to what the server needs to run, also build the
image and play a game in it. This needs Docker on Linux:

```sh
git archive HEAD | docker build --tag hanabi -
node server/tests/hosting.mjs hanabi
```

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

## Hosting

The site and the server run on one small [Fly.io](https://fly.io) machine, with
the saved games on its disk. The settings are in `fly.toml`. This puts the last
commit online, without changes that aren't committed:

```sh
./deploy.sh <app name>    # https://<app name>.fly.dev
```

It needs `flyctl`, and an app made once with `flyctl apps create <app name>`. The
name must be new to all of Fly.io, and everyone can see it. The build stops if
[Gitleaks](https://github.com/gitleaks/gitleaks) finds a secret in the files. A
deploy takes the site away for some seconds. Everyone is back in their room afterwards.

The server only takes players from the addresses in `HANABI_ORIGIN`, in `deploy.sh`.
To add your own, put it there and deploy, run `flyctl certs add <address> --app
<app name>`, and add the DNS record that it shows.

## Feedback

Players can send feedback from every screen. It is saved in the same file as the
games, with the player's name, the variant, their browser and the version. Reading
it takes a secret key, which is set once, on the computer that deploys:

```sh
key=$(openssl rand -hex 24)
flyctl secrets set "HANABI_FEEDBACK_KEY=$key" --app <app name>
echo "https://<app name>.fly.dev/feedback#$key"
```

The last line prints the link of the page with all feedback. Anyone with the link
can read it. To make a new link, and stop the old one, run this again. Never commit
the key.

## Rules agreement test

The server uses hanabi-live's Rust engine, and the browser uses its TypeScript
rules. This plays random games through both and prints any variant, seed and move
where they disagree. It needs both Node and Rust, and takes about 7 minutes.

```sh
cd client
npm run agreement
```

`check.sh` doesn't run it. Run it whenever `vendor/hanabi-live` is updated.

## Playthrough of every variant

This plays a full game of each variant with a real browser page for each player
and a real server, prints what goes wrong, and saves two pictures of each game in
`client/build/playthrough/`. It needs Node, Rust and
[Playwright](https://playwright.dev), and takes about 45 minutes with two players.
Its first lines say how to play only some variants, or with up to five players.

```sh
(cd server && cargo build --release)
cd client
npm run build
npm install --no-save playwright@1.63.0 && npx playwright install chromium
npm run playthrough
```

`check.sh` doesn't run it. Run it after changes to the cards, the clues or the stacks.
