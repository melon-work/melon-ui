# CLAUDE.md

本文件为 Claude Code (claude.ai/code) 在本项目中工作时提供指引。使用中文。

## 项目概述

**melon-web** — 基于 Vue 3 + TypeScript + Vite 的 Rust IDE Web 前端，JetBrains 风格三栏布局。通过 WebSocket 与后端 `melon-sys`（Rust，位于 `../melon-sys`）通信，协议为 LSP 风格帧 + JSON-RPC 2.0。支持 Wujie 微前端插件扩展。

## 常用命令

```bash
# 依赖在 melon-ui 根统一安装（npm workspaces）：在 ../ 下执行 npm install
npm run dev          # 开发服务器（端口 5173）
npm run build        # 类型检查 + 生产构建 → dist/
npm run preview      # 预览生产构建
npm run test         # 运行所有测试
npx vitest           # 监视模式
npx vitest run src/views/project-panel/__tests__/FilterInput.spec.ts  # 单文件
```

## 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `VITE_WS_URL` | `ws://127.0.0.1:9001` | WebSocket 后端地址 |
| `VITE_USE_MOCK` | 开发 `true`，生产 `false` | 启用 Mock 处理器 |

`.env` 默认：`VITE_USE_MOCK=false`

## 技术栈

| 类别 | 技术 |
|------|------|
| 框架 | Vue 3 Composition API + `<script setup>` |
| 语言 | TypeScript 严格模式 |
| 构建 | Vite 5 |
| 编辑器 | Monaco Editor 0.47 |
| 微前端 | wujie-vue3 |
| 状态管理 | 自定义事件总线（无 Pinia/Vuex） |
| 样式 | Scoped CSS + CSS Custom Properties（无 Tailwind） |
| 路由 | 无 vue-router，App.vue 状态驱动视图切换 |
| 测试 | Vitest + @vue/test-utils + jsdom |
| 路径别名 | `@` → `src/` |

## 目录结构

```
melon-web/src/
├── api/                          # 通信层
│   ├── client.ts                 # JsonRpcClient 单例（WebSocket、LSP 帧、双向 RPC）
│   ├── index.ts                  # 高级 API 门面（文件对话框、文件操作、窗口控制）
│   └── types.ts                  # JSON-RPC 消息类型 + AuthState
├── components/                   # 布局与通用组件
│   ├── TitleBar.vue              # 标题栏
│   ├── StatusBar.vue             # 状态栏
│   ├── LeftIconBar.vue           # 左侧图标栏
│   ├── RightIconBar.vue          # 右侧图标栏
│   ├── LeftPanel.vue             # 左面板容器
│   ├── RightPanel.vue            # 右面板容器
│   ├── BottomPanel.vue           # 底部面板容器
│   ├── MainArea.vue              # 主编辑区
│   ├── PanelContainer.vue        # 面板通用容器（标题头 + 操作按钮 + 关闭）
│   ├── DialogManager.vue         # 对话框管理器
│   ├── ModalDialog.vue           # 模态对话框
│   ├── editor/MonacoEditor.vue   # Monaco 编辑器封装
│   └── plugin/                   # 插件容器
│       ├── PluginView.vue        # 插件统一入口（分发到 wujie/iframe）
│       ├── WujiePluginView.vue   # Wujie 微前端容器
│       └── IframePluginView.vue  # iframe 降级容器
├── composables/                  # 组合式函数
│   ├── useEventBus.ts            # 全局事件总线
│   ├── usePluginManager.ts       # 插件管理器
│   └── useTitleBarRegistry.ts    # TitleBar 组件注册表
├── config/                       # JSON 配置文件
│   ├── theme.json                # 主题颜色（深色 JetBrains 风格）
│   ├── title-bar.json            # 标题栏菜单 + 工具栏 + 区域配置
│   ├── status-bar.json           # 状态栏左右区域组件配置
│   ├── left-icon-bar.json        # 左侧图标栏（上方/下方图标组）
│   └── right-icon-bar.json       # 右侧图标栏（上方/下方图标组）
├── mock/                         # Mock 后端处理器
│   ├── index.ts                  # 注册中心 + mockCall() + isMockEnabled()
│   ├── auth.ts                   # client/authorize
│   ├── fs.ts                     # fs/readFile, fs/readDir
│   └── window.ts                 # window/minimize, maximize, close
├── theme/
│   └── index.ts                  # 读取 theme.json → CSS 自定义属性 → :root
├── types/                        # TypeScript 类型定义
│   ├── config.ts                 # 布局/面板/视图/状态栏类型
│   └── plugin.ts                 # 插件清单类型
├── views/                        # 视图组件（按功能模块组织）
│   ├── ViewRegistry.ts           # 视图注册表（32 个视图集中注册）
│   ├── project-panel/            # 项目文件树（TreeNode, FilterInput, ContextMenu）
│   ├── structure/                # 结构视图
│   ├── terminal/                 # 终端
│   ├── problems/                 # 问题面板
│   ├── output/                   # 输出面板
│   ├── run/                      # 运行面板
│   ├── debug/                    # 调试面板
│   ├── git/                      # Git 面板
│   ├── todo/                     # TODO 面板
│   ├── settings/                 # 设置面板
│   ├── search/                   # 搜索结果
│   ├── favorites/                # 收藏夹
│   ├── database/                 # 数据库面板
│   ├── cargo/                    # Cargo 面板
│   ├── modules/                  # 模块面板
│   ├── ai-assistant/             # AI 助手
│   ├── editor/                   # Monaco 编辑器标签页
│   ├── welcome/                  # 欢迎页
│   ├── help/                    # 帮助文档视图（内置开发文档，content/ 为章节 md）
│   ├── external/                # 外部页面视图（api-docs 复用）
│   ├── help-shortcuts/           # 快捷键对话框
│   ├── about/                    # 关于对话框
│   ├── new-project/              # 新建项目对话框
│   ├── login/                    # 登录视图（不在 ViewRegistry，由认证流程控制）
│   ├── titlebar/                 # TitleBar 内嵌组件
│   │   ├── ProjectNameBadge.vue  # 项目名徽章
│   │   └── SearchBox.vue         # 全局搜索框
│   └── statusbar/                # StatusBar 内嵌组件
│       ├── LspStatus.vue         # LSP 状态指示
│       ├── GitBranch.vue         # Git 分支
│       ├── GitChanges.vue        # Git 修改文件数
│       ├── CursorPosition.vue    # 光标位置（Ln, Col）
│       ├── FileEncoding.vue      # 文件编码
│       ├── EolFormat.vue         # 换行符格式
│       ├── LanguageMode.vue      # 语言模式
│       └── AppVersion.vue        # 应用版本号
├── App.vue                       # 根布局管理器 + 事件总线中枢
├── main.ts                       # 应用入口
└── style.css                     # 全局样式
```

## 核心架构

### 1. 布局编排（App.vue）

App.vue 维护三个响应式状态：

- **`activeViews`**：`{ left, right, bottomLeft, bottomRight }` — 各面板激活的视图 ID
- **`mainTabState`**：`{ tabs: MainTab[], activeTabId }` — 中央编辑区标签页
- **`activeDialogs`**：`DialogInstance[]` — 模态对话框栈

布局层级：`TitleBar` → `DialogManager` → `LeftIconBar` / `CenterColumn(LeftPanel + MainArea + RightPanel + BottomPanel)` / `RightIconBar` → `StatusBar`

### 2. 视图注册表（ViewRegistry.ts）

所有 UI 表面在 `viewRegistry` Map 中注册，共 32 项。`ViewDefinition` 字段：

| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | string | 唯一标识，用于事件总线路由 |
| `component` | Component | `defineAsyncComponent` 懒加载 |
| `title` | string | 面板标题头显示 |
| `icon` | string? | 图标栏/标签页图标 |
| `singleton` | boolean | `true` = 只允许一个实例 |
| `closable` | boolean | 是否可关闭 |
| `defaultTarget` | ViewTarget? | 无上下文时的默认打开位置 |
| `showHeader` | boolean? | 面板容器是否渲染标题头（默认 true） |
| `headerActions` | PanelAction[]? | 标题头操作按钮 |

**面板视图**（由 PanelContainer 包裹）：

| 视图 ID | 标题 | 默认位置 | showHeader | headerActions |
|---------|------|----------|------------|---------------|
| `project-panel` | 项目 | left | ✓ | 刷新、折叠全部 |
| `search-results` | 搜索结果 | left | ✓ | 刷新 |
| `favorites` | 收藏夹 | left | ✓ | 刷新 |
| `database` | 数据库 | left | ✓ | 刷新 |
| `structure` | 结构 | right | ✓ | 刷新 |
| `settings` | 设置 | right | ✓ | — |
| `cargo` | Cargo | right | ✓ | 刷新 |
| `modules` | 模块 | right | ✓ | 刷新 |
| `ai-assistant` | AI 助手 | right | ✓ | 清空对话 |
| `terminal` | 终端 | bottom-left | ✗ | — |
| `problems` | 问题 | bottom-left | ✓ | 刷新、清空 |
| `output` | 输出 | bottom-left | ✓ | 清空 |
| `run` | 运行 | bottom-left | ✓ | 重新运行、停止 |
| `debug` | 调试 | bottom-right | ✗ | — |
| `git` | Git | bottom-right | ✓ | 刷新 |
| `todo` | TODO | bottom-right | ✓ | 刷新、新建 |

**主标签页**：

| 视图 ID | 标题 | singleton | 说明 |
|---------|------|-----------|------|
| `welcome-page` | 欢迎 | ✓ | 欢迎页 |
| `editor` | 编辑器 | ✗ | Monaco 编辑器，每个文件一个实例 |
| `help-docs` | 文档 | ✓ | 内置开发文档（help/HelpDocsView.vue，章节 md 在 views/help/content/） |
| `api-docs` | API 文档 | ✓ | 外部页面视图 |
| `wujie-plugin` | 插件 | ✗ | 通用插件容器，按插件 ID 多实例 |

**对话框**：

| 视图 ID | 标题 | singleton |
|---------|------|-----------|
| `about` | 关于 Melon Work | ✓ |
| `new-project` | 新建项目 | ✗ |
| `help-shortcuts` | 快捷键 | ✓ |

**TitleBar 内嵌组件**（`closable: false`，无 defaultTarget）：

| 视图 ID | 标题 |
|---------|------|
| `project-name-badge` | 项目名 |
| `search-box` | 搜索 |

**StatusBar 内嵌组件**（`closable: false`，无 defaultTarget）：

| 视图 ID | 标题 |
|---------|------|
| `lsp-status` | LSP 状态 |
| `git-branch` | Git 分支 |
| `git-changes` | Git 更改 |
| `cursor-position` | 光标位置 |
| `file-encoding` | 文件编码 |
| `eol-format` | 换行符 |
| `language-mode` | 语言模式 |
| `app-version` | 版本 |

> **新增视图流程**：创建组件 → 在 [`views.json`](src/config/views.json) 中声明 → `ViewRegistry.ts` 自动加载注册 → 通过事件总线 `emitViewAction({ viewId, action: 'open' })` 打开。
>
> `views.json` 字段与 `ViewDefinition` 对应，`component` 为 `src/views/` 下的相对路径（如 `editor/EditorView.vue`）。`ViewRegistry.ts` 通过 `import.meta.glob('./**/*.vue')` 自动发现并懒加载组件。

### 3. 事件总线（useEventBus.ts）

全局事件总线，模块级单例，Map 结构 pub/sub。四个事件族：

| 事件族 | 载荷类型 | 用途 | 中央订阅者 |
|--------|----------|------|-----------|
| `view-action` | `ViewActionPayload` | 打开/切换/关闭视图 | App.vue |
| `cmd-action` | `{ action: string }` | 应用级命令（open-file, save, toggle:xxx） | App.vue |
| `panel-action` | `PanelActionPayload` | 面板标题头按钮点击 | 各面板组件 |
| `status-update` | `{ componentId, data }` | 状态栏组件更新自身显示 | StatusBar 子组件 |

**ViewActionPayload**：`{ viewId, action: 'open'|'toggle'|'close'|'focus', target?, params? }`

### 4. TitleBar 组件注册表（useTitleBarRegistry.ts）

支持运行时动态注册 TitleBar 内嵌组件到三个区域（left / center / right），插件可通过 `registerTitleBarComponent(zone, id, component, order)` 注入自定义组件。

### 5. 配置驱动的 Chrome

TitleBar、StatusBar、左右 IconBar 均由 JSON 配置驱动，通过 `viewId` 引用 ViewRegistry 中的组件。配置文件位于 `src/config/`。

### 6. 主题系统

`theme.json` 定义颜色 → `theme/index.ts` 挂载时写入 `:root` CSS 自定义属性 → App.vue 计算属性 `cssVars` 绑定内联样式。当前主题：深色 JetBrains 风格（`--bg-darkest: #1e1f22`, `--bg-dark: #2b2d30`, `--accent-orange: #c97a2e`）。

## 后端通信

### WebSocket 客户端（api/client.ts）

单例 `rpcClient`（JsonRpcClient）管理一条 WebSocket 连接：

- **帧格式**：HTTP 风格头部（`Content-Length` + 可选 `Target`/`Source`/`Route-Id`）+ `\r\n\r\n` + JSON 体
- **双向 RPC**：前端 `rpcClient.call(method, params, target)` 调后端；组件 `rpcClient.registerMethod(componentId, methodName, handler)` 供后端回调
- **通知**：`rpcClient.onNotification(method, handler)` 订阅，`queueMicrotask` 派发防阻塞
- **消息分发**：`msg.id` ∈ pending → 响应 / `msg.id` ∉ pending → 后端请求 / 无 `msg.id` → 通知
- **自动重连**：指数退避 1s → 2s → 4s → ... → 30s；`disconnect()` 不触发重连
- **Mock 模式**：`VITE_USE_MOCK=true` 时路由到 `src/mock/` 处理器（100-300ms 延迟）

### API 层（api/index.ts）

`api` 门面封装：
- **文件对话框**：`openFileDialog`、`openFolderDialog` — 浏览器 `<input>` 元素
- **文件操作**：`readFile`、`readDir` — 优先本地上传缓存，否则 JSON-RPC → `core-fs`
- **窗口控制**：`minimize`、`maximize`、`close` — 浏览器全屏 API

### 认证流程

1. LoginView 输入用户名/密码
2. `rpcClient.connect()` 建立 WebSocket
3. `rpcClient.register()` → `client/authorize` → 后端 `#core-user` argon2 验证
4. 成功 → `routingId = 用户名`，`authState.isAuthenticated = true`
5. 默认账号：`admin` / `admin`

## 插件系统（usePluginManager.ts）

`PluginManifest` 三种入口：

| 类型 | 说明 |
|------|------|
| `internal` | 映射到 viewRegistry 视图 |
| `wujie` | Wujie 微前端容器加载远程 URL |
| `iframe` | iframe 降级方案 |

插件声明 `slots`（`left-bar`/`right-bar`/`bottom-*-bar`）在图标栏显示。Wujie 插件通过 `window.$wujie.props` 接收 `callRpc` 和 `onNotification`。插件可注册 TitleBar 组件（`titlebarComponents` 字段）。

## 后端服务（melon-sys）概要

后端位于 `../melon-sys`，Rust Edition 2021 + Tokio。

| 项目 | 说明 |
|------|------|
| 协议 | LSP 风格帧 + JSON-RPC 2.0（与前端一致） |
| 存储 | 文件型 JSON 持久化（`data/config/`），无 SQL |
| 传输 | WebSocket :9001 / TCP / Stdio |
| 认证 | argon2 密码哈希 |
| 配置 | `config/melon-sys.toml` |

**Crate 结构**：`melon-protocol` → `melon-transport` → `melon-plugin-api` → `melon-router` → `melon-manager` → `melon-plugin` → `melon-server` → `melon-app`

**核心 RPC 目标**：
- `#host` — 健康检查、插件/客户端管理、系统关闭
- `#core-user` — 用户认证、CRUD
- `#core-auth` — API Key 管理
- `#core-config` — 配置键值存储

**帧格式**：`Content-Length: {len}\r\nTarget: {plugin}\r\n\r\n{JSON-RPC}`

### 后端启动

```bash
# 推荐：使用 dist 预编译（无需编译后端）
cd ..\..\melon-sys\dist\dev && melon-app.exe

# 如 dist 不存在，先打包
cd ..\..\melon-sys && scripts\pack-dev.bat

# 从源码启动（需修改后端代码时）
cargo run -p melon-app -- --ws 127.0.0.1:9001
```

## 开发模式

### 连接真实后端

1. 启动后端（见上方）
2. `.env` 中 `VITE_USE_MOCK=false`
3. `npm run dev`
4. 访问 `http://localhost:5173`，`admin/admin` 登录

### Mock 模式

1. `VITE_USE_MOCK=true`（开发模式默认）
2. `npm run dev`
3. Mock 处理器：`client/authorize`、`fs/readFile`、`fs/readDir`、`window/minimize|maximize|close`
4. 无需启动后端

## 开发约定

- **新增 RPC 调用**：`rpcClient.call(method, params, target)`，`target` 为插件 ID（如 `core-fs`、`#core-user`）
- **新增视图**：创建组件 → 在 `views.json` 中声明 → `ViewRegistry.ts` 自动注册 → `emitViewAction({ viewId, action: 'open' })`
- **TitleBar 新增元素**：统一走 `title-bar.json` 定义——自治组件放 `src/views/titlebar/`，在 `views.json` 注册后经 `areas.left/center/right` 声明挂载（参照 `UserMenu.vue`/`InstanceSwitcher.vue`：自治、自带交互守卫、事件总线通信）；菜单项/工具栏按钮改 `menus`/`toolbar`。**禁止**在 `TitleBar.vue` 硬编码新元素（窗口控制三键等窗口 chrome 除外）
- **样式**：`<style scoped>` + CSS 自定义属性，不用 CSS 框架
- **测试**：Vitest + @vue/test-utils，放在 `__tests__/` 目录
- **前后端协议**：前端 LSP 帧解析须与后端 `melon-protocol` 保持同步
- **跨组件通信**：事件总线优先，不 prop drilling
- **LoginView**：不在 ViewRegistry，由 App.vue 认证状态独立控制

---

# Claude Code 工作流配置：superpowers + gstack

## 核心原则

1. **流程归 superpowers**：plan / brainstorm / debug / TDD / verify / code review
2. **执行归 gstack**：浏览器 / QA / ship / deploy / canary / 护栏
3. **独立 reviewer**：verification 和 code-review 分两个 pass，不在同一上下文合并
4. **证据优先**：没有测试/截图/QA 报告不算完成
5. **歧义先 brainstorm**：创造性工作前先 brainstorming
6. **最短路径优先**：能一个 skill 解决的，不升级完整闭环

## 任务分流

| 规模 | 流程 |
|------|------|
| **只读** | 直接处理；bug 排查用 systematic-debugging |
| **轻量** | 单文件/小范围 → 直接实现 + 定向验证 + 必要时 /browse |
| **中等** | 多文件边界清晰 → 短 brainstorming + 短 plan + 实现 + /qa + verification |
| **大型** | 跨模块/新架构 → 完整闭环：brainstorming → plan → review → 实现 + TDD → /qa → verify → code-review → /ship → /canary |

## Subagent 策略

**派子代理**：用户要求并行 / 2-4 个独立只读任务 / 无共享状态
**不派**：顺序依赖 / 改同一文件 / 根配置变更 / 单一 bug 修复 / 根因未明的调试

## 安全护栏

- `rm -rf` / `DROP TABLE` / `force-push` / `git reset --hard` / `kubectl delete` → 必须先过 /careful 或 /guard
- 敏感模块用 /freeze 限定可改范围
- /ship 和 /land-and-deploy 需用户明确确认
- 不硬编码密钥/凭证/API Key
- 参数化查询，不拼接 SQL/Shell

## Change Delivery Gate

完成/commit/push/PR 前必须：

1. 已完成相关验证，如实报告结果
2. 已过质量门禁（review / verification）
3. 关键验证无法执行时明确说明原因
4. 禁止虚构命令输出
5. 无验证证据不得声称"通过"/"完成"
