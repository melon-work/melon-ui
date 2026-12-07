# melon-ui

**English** | [简体中文](./README.zh-CN.md)

The front end of [Melon Work](https://github.com/melon-work/melon): a web IDE and an Electron desktop shell.

| Directory | Contents |
|-----------|----------|
| `melon-web/` | The Web IDE. Vue 3, TypeScript, Vite, Monaco Editor. |
| `melon-desktop/` | The Electron shell. It starts the Melon back end and loads the web build. |

The front end talks to the back end over WebSocket with framed JSON-RPC 2.0 messages, through the `@melon-work/rpc` package from [melon-rpc](https://github.com/melon-work/melon-rpc).

## Requirements

- Node 20 or later, and npm.
- A running Melon host to connect to. Take it from the desktop builds on [melon](https://github.com/melon-work/melon/releases), or from the standalone host builds on [melon-core](https://github.com/melon-work/melon-core).

## Build the web IDE

`melon-ui` is an npm workspaces root. Install once there, then work inside `melon-web`:

```sh
npm install
cd melon-web
npm run build      # type-checks, then writes dist/
npm run dev        # development server on port 5173
npm test           # unit tests (vitest)
```

`dist/` uses relative asset paths, so it can be served from a sub-path. Put any static server in front of it and reverse-proxy two locations to the back end: `/ws` for the WebSocket and `/plugins` for plugin pages. Alternatively, let the back end serve the files itself by setting `web_root` under `[server.http]` in `melon-sys.toml`.

The connection settings of the development server are in `melon-web/.env` and `melon-web/.env.development`.

The four version constants (`__MELON_VERSION__` and friends) come from `scripts/version.mjs`. In this repository that file is generated at export time and its values are fixed: a snapshot published under the tag `vX.Y.Z` builds a front end that reports `X.Y.Z`, whatever the state of your local clone.

## Desktop shell

```sh
cd melon-desktop
npm install
npm run dev        # compiles and starts Electron against a local back end
```

In development mode the shell starts the back end from a `melon-sys` directory next to this repository and expects a `cargo` build inside it. That directory is not published here, so a complete desktop package cannot be produced from this repository alone. Use the builds on the [melon](https://github.com/melon-work/melon) repository for a ready-to-run application.

## Tests

Unit tests run with `npm test` inside `melon-web`. One of them reads `test-tools/kdf-vector.json`, a test vector shared with the other Melon components. The Playwright tests in `melon-web/e2e` need a running back end.

## License

[Apache-2.0](./LICENSE)
