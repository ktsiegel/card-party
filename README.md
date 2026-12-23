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

Deploy only the output of `npm run release`, which adds the source zip the GPL requires.

## License

GPL-3.0-only. See `LICENSE` and `CREDITS.md`.
