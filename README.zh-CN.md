# melon-ui

[English](./README.md) | **简体中文**

[Melon Work](https://github.com/melon-work/melon) 的前端：一个 Web IDE，以及一个 Electron 桌面壳。

| 目录 | 内容 |
|------|------|
| `melon-web/` | Web IDE。Vue 3、TypeScript、Vite、Monaco Editor。 |
| `melon-desktop/` | Electron 桌面壳。它启动 Melon 后端并加载 Web 构建产物。 |

前端通过 WebSocket 用分帧的 JSON-RPC 2.0 消息与后端通信，用的是 [melon-rpc](https://github.com/melon-work/melon-rpc) 里的 `@melon-work/rpc` 包。

## 环境要求

- Node 20 或更高版本，以及 npm。
- 一个正在运行的 Melon 宿主用于连接。可以取 [melon](https://github.com/melon-work/melon/releases) 发布的桌面构建，也可以取 [melon-core](https://github.com/melon-work/melon-core) 发布的单独宿主包。

## 构建 Web IDE

`melon-ui` 是 npm workspaces 的根目录。在这里安装一次，然后到 `melon-web` 里操作：

```sh
npm install
cd melon-web
npm run build      # 先做类型检查，再输出 dist/
npm run dev        # 开发服务器，端口 5173
npm test           # 单元测试（vitest）
```

`dist/` 使用相对资源路径，所以可以部署在子路径下。在它前面放任意静态服务器，并把两个位置反向代理到后端：WebSocket 用 `/ws`，插件页面用 `/plugins`。也可以让后端自己托管这些文件：在 `melon-sys.toml` 的 `[server.http]` 下设置 `web_root`。

开发服务器的连接设置在 `melon-web/.env` 和 `melon-web/.env.development` 里。

四个版本常量（`__MELON_VERSION__` 等）来自 `scripts/version.mjs`。这个文件在导出时生成，值是固化的：标签为 `vX.Y.Z` 的快照构建出来的前端就报告 `X.Y.Z`，与本地克隆的状态无关。

## 桌面壳

```sh
cd melon-desktop
npm install
npm run dev        # 编译并启动 Electron，连接本地的后端
```

开发模式下，桌面壳从与本仓库相邻的 `melon-sys` 目录启动后端，并要求那里已有 `cargo` 构建产物。这个目录没有公开，所以仅凭本仓库无法制作出完整的桌面包。要直接可用的应用，请使用 [melon](https://github.com/melon-work/melon) 仓库发布的构建。

## 测试

单元测试在 `melon-web` 里用 `npm test` 运行。其中有一个会读取 `test-tools/kdf-vector.json`，它是与 Melon 其他部分共用的测试向量。`melon-web/e2e` 下的 Playwright 测试需要一个正在运行的后端。

## 许可证

[Apache-2.0](./LICENSE)
