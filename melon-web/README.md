# Melon Web

基于 Vue 3 + TypeScript + Vite + 无界(Wujie) 构建的 Web IDE。通过 WebSocket 以 **扩展 LSP 分帧的 JSON-RPC 2.0** 协议连接后端服务，支持双向调用与插件化扩展。

---

## 技术栈

| 技术 | 版本 | 用途 |
|------|------|------|
| Vue | ^3.4.21 | UI 框架 |
| TypeScript | ^5.4.3 | 类型系统 |
| Vite | ^5.2.0 | 构建工具 |
| monaco-editor | ^0.47.0 | 代码编辑器 |
| wujie-vue3 | latest | 微前端插件容器 |

---

## 快速开始

### 安装依赖

```bash
npm install
```

### 开发模式

```bash
npm run dev
# 默认启动在 http://localhost:5173
```

### 生产构建

```bash
npm run build
# 输出到 dist/ 目录
```

---

## 目录结构

```
melon-web/
├── src/
│   ├── api/                  # 统一 API 层
│   │   ├── types.ts          # JSON-RPC 2.0 类型定义
│   │   ├── client.ts         # WebSocket JSON-RPC 客户端（LSP 分帧、双向调用）
│   │   ├── mock/             # Mock 层（开发环境自动启用）
│   │   │   ├── index.ts
│   │   │   ├── auth.ts
│   │   │   ├── fs.ts
│   │   │   └── window.ts
│   │   └── index.ts          # 对外 API：文件对话框、文件读写、窗口控制
│   ├── config/
│   │   ├── theme.json         # 主题变量
│   │   ├── title-bar.json     # TitleBar 配置（logo/menus/toolbar/areas）
│   │   └── status-bar.json    # StatusBar 配置（left/right 区域组件）
│   ├── views/
│   │   ├── ViewRegistry.ts    # 视图注册中心（面板/对话框/标题栏组件/状态栏组件）
│   │   ├── titlebar/          # TitleBar 内嵌组件
│   │   │   ├── ProjectNameBadge.vue
│   │   │   └── SearchBox.vue
│   │   ├── statusbar/         # StatusBar 内嵌组件
│   │   │   ├── LspStatus.vue
│   │   │   ├── GitBranch.vue
│   │   │   ├── GitChanges.vue
│   │   │   ├── CursorPosition.vue
│   │   │   ├── FileEncoding.vue
│   │   │   ├── EolFormat.vue
│   │   │   ├── LanguageMode.vue
│   │   │   └── AppVersion.vue
│   │   ├── panels/            # 面板视图
│   │   └── dialogs/           # 对话框视图
│   ├── components/
│   │   ├── plugin/
│   │   │   ├── PluginView.vue       # 插件统一入口
│   │   │   ├── WujiePluginView.vue  # 无界微前端容器
│   │   │   └── IframePluginView.vue # iframe 降级容器
│   │   ├── PanelContainer.vue       # 面板通用容器（header + body）
│   │   ├── LeftIconBar.vue          # 左侧图标栏
│   │   ├── RightIconBar.vue         # 右侧图标栏
│   │   ├── MainArea.vue             # 中央 Tab 区域
│   │   └── ...
│   ├── composables/
│   │   ├── useEventBus.ts     # 事件总线（view-action / panel-action / cmd-action）
│   │   └── usePluginManager.ts # 插件管理器
│   ├── types/
│   │   ├── config.ts          # 核心类型（ViewActionPayload / PanelAction / ...）
│   │   └── plugin.ts          # 插件类型（PluginManifest / PluginSlot）
├── index.html
├── vite.config.ts
├── tsconfig.json
└── package.json
```

---

## WebSocket JSON-RPC 通信

所有后端通信通过一条 WebSocket 连接，协议为 **扩展 LSP 分帧的 JSON-RPC 2.0**。

### 默认连接地址

```
ws://localhost:8080
```

可通过环境变量覆盖：

```bash
VITE_WS_URL=ws://your-server:8080 npm run dev
```

### LSP 分帧协议

每条消息由 **HTTP 风格 Header** + **\r\n\r\n** + **JSON body** 组成：

```
Content-Length: 85\r\n
Target: core-fs\r\n
\r\n
{"jsonrpc":"2.0","id":1,"method":"fs/readFile","params":{"path":"src/main.rs"}}
```

**Header 字段：**

| Header | 方向 | 说明 |
|--------|------|------|
| `Content-Length` | 双向 | body 字节长度（必需） |
| `Target` | 请求 | 目标服务/组件的 target ID |
| `Source` | 后端→前端 | 调用方的 target ID |
| `Route-Id` | 后端→前端 / 前端→后端响应 | 请求-响应关联 ID，响应时原样带回 |

### 四种消息方向

| 方向 | Header | Body |
|------|--------|------|
| 前端请求 → 后端 | `Content-Length` + `Target: xxx` | JSON-RPC Request |
| 后端响应 → 前端 | `Content-Length` | JSON-RPC Response（按 `id` 匹配） |
| 后端请求 → 前端 | `Content-Length` + `Source: xxx` + `Route-Id: xxx` | JSON-RPC Request（无 `Target`） |
| 前端响应 → 后端 | `Content-Length` + `Route-Id: xxx` | JSON-RPC Response |

### 双向调用

前端不再是纯客户端，后端也可以通过 WebSocket 主动调用前端暴露的方法。

**组件注册方法：**

```typescript
import { rpcClient } from '@/api/client'

// 在组件中注册
const unregister = rpcClient.registerMethod('editor', 'getContent', (params) => {
  return editorInstance.getValue()
})

// 组件卸载时注销
onUnmounted(() => unregister())
```

- 方法名强制 `componentId/methodName` 格式，如 `editor/getContent`、`terminal/sendInput`
- Wujie/iframe 插件同样通过 `rpcClient.registerMethod` 注册方法
- 后端调用前端时，方法名如 `editor/getContent`，响应错误中 `error.data.componentId` 为 `editor`

### 防阻塞设计

`client.ts` 中所有服务端推送的 notification handler 均通过 `queueMicrotask` 异步化派发，避免单个耗时插件阻塞事件循环导致后续消息堆积。

---

## 登录认证流程

```
打开页面 → 自动连接 WebSocket → 显示 LoginView
   │
   ▼
输入用户名密码 → 点击登录
   │
   ▼
发送 register JSON-RPC 请求（Target: system）
   │
   ▼
服务端校验通过 → authState.isAuthenticated = true
   │
   ▼
自动进入 IDE 主界面
```

- **注册名 = 用户名**：WebSocket 注册时 `params.target = user`，后端以此 target 路由消息到该连接
- 校验失败：显示错误提示，WebSocket 由服务端断开
- 连接断开：`authState.isAuthenticated` 自动置为 `false`，自动返回登录界面，同时触发**自动重连**（指数退避：1s → 2s → 4s ... 最大 30s），重连成功后需重新输入用户名密码登录
- 主动退出：`api.close()` 调用 `disconnect()`，不再自动重连
- 超时未认证：服务端主动断开连接

### Mock 模式登录

开发环境自动启用 Mock，无需后端即可测试：

| 用户名 | 密码 |
|--------|------|
| admin  | admin |

---

## Mock 模式

开发环境（`import.meta.env.DEV === true`）自动启用 Mock。可通过环境变量显式控制：

```bash
VITE_USE_MOCK=true  npm run dev   # 强制启用
VITE_USE_MOCK=false npm run dev   # 强制禁用（必须连接真实后端）
```

### 已实现的 Mock 方法

| 方法 | 说明 |
|------|------|
| `register` | 用户名密码校验 + target 注册 |
| `fs/readFile` | 读取预设文件内容 |
| `fs/readDir` | 读取预设目录结构 |

### 扩展 Mock

在 `src/mock/index.ts` 的 `mockHandlers` 中添加新方法：

```typescript
mockHandlers['your/method'] = (params) => {
  return { data: 'mock result' }
}
```

---

## 插件系统（无界微前端）

支持三种插件入口类型：

| 类型 | 说明 | 使用场景 |
|------|------|----------|
| `internal` | 复用 ViewRegistry 中已有的视图 | 内置功能扩展 |
| `wujie` | 无界微应用 | 独立团队开发的复杂插件 |
| `iframe` | 简单 iframe | 第三方页面嵌入 |

### 注册插件

```typescript
import { usePluginManager } from '@/composables/usePluginManager'

const { initPlugins } = usePluginManager()

initPlugins([
  {
    id: 'rust-analyzer',
    name: 'Rust Analyzer',
    version: '1.0.0',
    icon: '⚙',
    entry: {
      type: 'wujie',
      url: 'http://localhost:3001'
    },
    slots: [
      { bar: 'left-bar', order: 10 }      // 挂载到左侧栏
    ],
    activate: {
      singleton: true   // 同一插件只打开一个实例
    }
  }
])
```

### 插件配置字段

```typescript
interface PluginManifest {
  id: string              // 唯一标识
  name: string            // 显示名称
  version: string         // 版本
  icon?: string           // 图标 emoji
  description?: string    // 描述
  entry: {
    type: 'internal' | 'wujie' | 'iframe'
    viewId?: string       // internal 类型使用
    url?: string          // wujie / iframe 类型使用
  }
  slots: Array<{
    bar: 'left-bar' | 'right-bar' | 'bottom-left-bar' | 'bottom-right-bar'
    icon?: string         // 覆盖默认图标
    title?: string        // 覆盖默认标题
    order?: number        // 排序权重
  }>
  permissions?: string[]  // 权限列表
  activate?: {
    onStartup?: boolean   // 启动时自动激活
    singleton?: boolean   // 是否单例
  }
}
```

### 插件通信

插件内部通过 `props` 获取 JSON-RPC 调用能力：

```typescript
// 子应用（无界插件）
const { callRpc, onNotification } = window.$wujie.props

// 调用后端方法
const content = await callRpc('fs/readFile', { path: 'src/main.rs' })

// 订阅服务端推送
onNotification('lsp/diagnostics', (params) => {
  console.log('收到诊断信息:', params)
})
```

---

## 环境变量

| 变量名 | 默认值 | 说明 |
|--------|--------|------|
| `VITE_WS_URL` | `ws://localhost:8080` | WebSocket 服务端地址 |
| `VITE_USE_MOCK` | `true`（开发环境） | 是否启用 Mock |

---

## API 目录说明

### `src/api/index.ts`

对外统一 API，替代原 Electron 的 `window.electronAPI`：

| 方法 | 说明 |
|------|------|
| `api.openFileDialog()` | 触发 `<input type="file">`，返回文件名数组 |
| `api.openFolderDialog()` | 触发 `<input webkitdirectory>`，返回根文件夹名 |
| `api.readFile(path)` | 优先读前端缓存，否则 JSON-RPC 请求后端（Target: core-fs） |
| `api.readDir(path)` | 优先读前端缓存，否则 JSON-RPC 请求后端（Target: core-fs） |
| `api.minimize()` | 退出浏览器全屏 |
| `api.maximize()` | 请求浏览器全屏 |
| `api.close()` | 断开 WebSocket 并退出登录 |

### `src/api/client.ts`

`rpcClient` 提供：

| 方法 | 说明 |
|------|------|
| `rpcClient.connect()` | 建立 WebSocket 连接 |
| `rpcClient.disconnect()` | 断开连接（主动断开不触发重连） |
| `rpcClient.register(user, password)` | 发送注册请求（注册名 = 用户名，Target: system） |
| `rpcClient.call(method, params, target)` | 发送 JSON-RPC 请求，需指定 target |
| `rpcClient.registerMethod(componentId, methodName, handler)` | 注册前端可被后端调用的方法 |
| `rpcClient.onNotification(method, handler)` | 订阅服务端通知 |

### 认证状态

`authState`（响应式对象）：

```typescript
{
  isConnected: boolean      // WebSocket 是否已连接
  isAuthenticated: boolean  // 是否已通过认证
  isConnecting: boolean     // 是否正在连接中
  lastError?: string        // 最后一次错误信息
}
```

---

## 面板 Header 系统

所有侧边栏/底部面板通过 `PanelContainer.vue` 统一渲染 header：

- `showHeader: true`（默认）：容器统一渲染 header（标题 + 工具按钮 + 关闭按钮）
- `showHeader: false`：视图组件完全自治，通过 `inject('panelContext')` 获取关闭能力

工具按钮点击后通过事件总线 `panel-action` 派发，视图组件内部 `onPanelAction` 监听处理。

---

## TitleBar 配置驱动

TitleBar 的所有内容通过 `src/config/title-bar.json` 定义：

```json
{
  "logo": { "icon": "M", "text": "Melon" },
  "menus": [...],
  "toolbar": [...],
  "areas": {
    "left": [
      { "id": "project-name", "viewId": "project-name-badge" }
    ],
    "center": [
      { "id": "search", "viewId": "search-box" }
    ],
    "right": []
  }
}
```

- `areas.left` / `areas.center` / `areas.right` 定义各区域的内嵌组件
- 组件通过 `viewId` 引用，必须在 `ViewRegistry.ts` 中注册
- 未定义的区域不显示任何内容
- 组件完全自治，通过事件总线与外部通信

---

## StatusBar 配置驱动

StatusBar 与 TitleBar 采用相同的设计：

```json
{
  "left": [
    { "id": "lsp-status", "viewId": "lsp-status" },
    { "id": "git-branch", "viewId": "git-branch" },
    { "id": "git-changes", "viewId": "git-changes" }
  ],
  "right": [
    { "id": "cursor-position", "viewId": "cursor-position" },
    { "id": "file-encoding", "viewId": "file-encoding" },
    { "id": "app-version", "viewId": "app-version" }
  ]
}
```

- 每个状态栏组件各自通过事件总线订阅独立事件（如 `git-branch-update`、`cursor-position-update`）
- 状态更新由组件自己实现，不再集中管理
- 组件在 `ViewRegistry.ts` 中注册，类型为 `singleton: true, closable: false`

---

## 开发建议

1. **新增视图**：在 `src/views/panels/` 创建组件，在 `ViewRegistry.ts` 注册，配置 `showHeader` / `headerActions`
2. **新增插件**：创建 `PluginManifest`，通过 `usePluginManager().initPlugins([...])` 注册
3. **新增 JSON-RPC 方法**：服务端实现后，前端通过 `rpcClient.call('method', params)` 调用
4. **样式变量**：统一使用 `src/config/theme.json` 中的 CSS 变量，如 `var(--bg-dark)`、`var(--accent-orange)`
