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

Deploy only builds of a clean commit. Those include a zip of their exact source,
which the GPL requires us to offer to players. Other builds print a warning.

## License

GPL-3.0-only. See `LICENSE` and `CREDITS.md`.
