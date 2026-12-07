// 插件管理 Mock 处理器（阶段 8a Task 5）
//
// 设计依据：未公开的设计文档 §6
//
// 8c 收窄：listInstalled 仅外部插件（内部插件/host 迁至 mock/entity.ts 的 entity/list）。
// Mock 数据：1 外部运行中（#plugin-ai-claude，plugin-stdio，category ["ai"]，hosted view + url view）
//          + 1 外部停止态（#plugin-demo-stopped）
// start/stop/restart 翻转状态并经 subscribeMockPluginState 回调桥接 plugin/stateChanged；
// scan 首次追加 #plugin-newcomer（含 url view），再次调用幂等返回空 loaded；
// unload 外部移除并推 Unloaded（内部插件已不在本仓库，unKnown id 返回 -32001）。
//
// 错误约定（与 mock/index.ts mockCall 对齐）：
// 返回 { error: { code, message } } 形状 → mockCall reject（同真实后端 JSON-RPC error）。

import type { PluginInfo, ScanResult } from '@/api/plugin'

// ── Mock 插件仓库 ──

const mockPlugins = new Map<string, PluginInfo>()

function seedPlugins(): void {
  mockPlugins.set('#plugin-ai-claude', {
    id: '#plugin-ai-claude',
    state: 'Running',
    name: 'AI Claude',
    version: '0.2.0',
    description: 'Claude Code AI 助手（外部 stdio 插件）',
    type: 'plugin-stdio',
    enabled: true,
    category: ['ai'],
    attributes: { provider: 'claude-code' },
    provides: { requests: [
      { method: 'ai/listSessions', description: '列出会话' },
      { method: 'ai/newSession', description: '新建会话' },
      { method: 'ai/sendMessage', description: '发送消息' },
    ], notifications: [] },
    requires: [{ target: '#core-config', methods: ['config/get'] }],
    ui: {
      views: [
        {
          id: 'ai-assistant-hosted',
          title: 'AI 助手（Hosted）',
          icon: 'codicon-hubot',
          hosted: 'web/',
          defaultTarget: 'right',
          singleton: true,
          panelSize: { width: 420 },
        },
        {
          id: 'ai-docs',
          title: 'Claude 文档',
          icon: 'codicon-book',
          url: 'https://example.com/',
          defaultTarget: 'main',
          singleton: true,
        },
      ],
      rightIconBar: {
        top: [
          {
            icon: 'codicon-hubot',
            title: 'AI 助手（Hosted）',
            action: 'view:#plugin-ai-claude/ai-assistant-hosted',
            order: 10,
          },
        ],
      },
      settings: [
        {
          id: 'assistant',
          label: 'AI 助手',
          category: 'AI Claude',
          icon: '🤖',
          scope: 'global',
          schema: {
            model: {
              type: 'string',
              default: 'claude-sonnet',
              description: '默认模型',
              placeholder: '模型名',
            },
            autoApprove: { type: 'boolean', default: false, description: '自动确认工具调用' },
            maxTurns: { type: 'number', default: 10, min: 1, max: 100, description: '单会话最大轮次' },
          },
        },
        // page 型设置域样例（未公开的设计文档 §3.1）：同一插件字段域 + 页面域
        // 并存（域内单形态）；view 引用本插件上方 ui.views 已声明的视图全名（hosted
        // 形态，与图标栏 view: 引用同等），数据面插件自管、不经设置页统一保存链路
        {
          id: 'assistant-page',
          label: 'AI 助手页面',
          category: 'AI Claude',
          icon: '🤖',
          order: 1,
          view: '#plugin-ai-claude/ai-assistant-hosted',
          keywords: ['助手页面'],
        },
      ],
    },
  })
  // 帮助文档内容型插件（feat/help-plugin）：plugin-static 样板——ui.views
  // component 引用内建 HelpDocsView + 纯 openView 命令 + 帮助菜单贡献；
  // docs/skills 贡献供给见 mock/contribution.ts（镜像 melon-plugins/melon-help）
  mockPlugins.set('#melon-help', {
    id: '#melon-help',
    state: 'Running',
    name: 'Melon Help',
    version: '1.0.0',
    description: '开发文档（docs 域 8 章）与 AI 操作技能——plugin-static 样板',
    type: 'plugin-static',
    enabled: true,
    category: ['docs'],
    attributes: {},
    provides: { requests: [], notifications: [] },
    requires: [],
    ui: {
      views: [
        {
          id: 'help-docs',
          title: '文档',
          icon: '📖',
          component: 'help/HelpDocsView.vue',
          singleton: true,
          closable: true,
          defaultTarget: 'main',
          showHeader: true,
        },
      ],
      commands: [
        { id: 'open-help-docs', title: '打开开发文档', openView: '#melon-help/help-docs' },
      ],
      titleBar: {
        menus: {
          help: [{ title: '文档', command: 'open-help-docs' }],
        },
      },
    },
  })
  // UI 贡献点迁移批 0 试点：#water-mcp 视图+图标经 manifest 贡献（镜像
  // melon-plugins/water-mcp/manifest.json 的 ui 节；宿主 config 已删静态条目）
  mockPlugins.set('#water-mcp', {
    id: '#water-mcp',
    state: 'Running',
    name: 'Water MCP',
    version: '0.1.0',
    description: 'MCP server subprocess lifecycle + third-party tool injection',
    type: 'plugin-stdio',
    enabled: true,
    category: ['water'],
    attributes: {},
    provides: { requests: [], notifications: [] },
    requires: [],
    ui: {
      views: [
        {
          id: 'mcp-settings',
          title: 'Water MCP',
          icon: '🔌',
          component: 'water/WaterMcpView.vue',
          singleton: true,
          closable: true,
          defaultTarget: 'left',
          showHeader: true,
          headerActions: [
            { id: 'new', icon: '＋', tooltip: '添加 Server' },
            { id: 'refresh', icon: '↻', tooltip: '刷新' },
          ],
        },
        {
          id: 'mcp-detail',
          title: 'MCP Server 详情',
          component: 'water/WaterMcpDetailView.vue',
          singleton: false,
          closable: true,
          defaultTarget: 'main',
          showHeader: true,
        },
      ],
      leftIconBar: {
        top: [{ icon: '🔌', title: 'Water MCP', action: 'view:#water-mcp/mcp-settings', order: 43 }],
      },
    },
  })
  // UI 贡献点迁移批 1：#water-session 会话面入口经 manifest 贡献（镜像
  // melon-plugins/water-session/manifest.json 的 ui 节；宿主 config 已删静态条目）
  mockPlugins.set('#water-session', {
    id: '#water-session',
    state: 'Running',
    name: 'Water Session',
    version: '0.1.0',
    description: 'Water session ledger + config + frontend facade',
    type: 'plugin-stdio',
    enabled: true,
    category: ['water'],
    attributes: {},
    provides: { requests: [], notifications: [] },
    requires: [],
    ui: {
      leftIconBar: {
        top: [{ icon: '💧', title: 'Water 会话', action: 'view:water-sessions', order: 40 }],
        bottom: [{ icon: '🌊', title: 'Water 活动', action: 'view:water-activity', order: 40 }],
      },
      rightIconBar: {
        top: [{ icon: '🧩', title: 'Context 组装能力', action: 'view:water-context', order: 40 }],
      },
      statusBar: {
        right: [{ id: 'water-status', viewId: 'water-status', order: 10 }],
      },
      commands: [
        {
          id: 'renameSession', title: '重命名会话', category: 'water', method: 'session/rename',
          prompt: {
            message: '会话「${context.title}」', hint: '输入新标题。',
            defaultValue: '${context.title}', param: 'title', confirmText: '重命名',
          },
        },
        { id: 'forkSession', title: '⎇ 分叉新会话', category: 'water', method: 'session/fork' },
        {
          id: 'deleteSession', title: '删除会话', category: 'water', method: 'session/delete',
          confirm: {
            message: '确定删除会话「${context.title}」？',
            hint: '消息记录软删，不可恢复显示。', confirmText: '删除',
          },
        },
      ],
      contextMenus: {
        'view/water-sessions/item/context': [
          { command: 'renameSession', group: '0_modify' },
          { command: 'forkSession', group: '1_session' },
          { command: 'deleteSession', group: '2_danger' },
        ],
      },
    },
  })
  // UI 贡献点迁移批 2：#water-llm 两视图+图标经 manifest 贡献（镜像
  // melon-plugins/water-llm/manifest.json 的 ui 节；宿主 config 已删静态条目）
  mockPlugins.set('#water-llm', {
    id: '#water-llm',
    state: 'Running',
    name: 'Water LLM Service',
    version: '0.1.0',
    description: 'LLM provider pool, credentials custody and usage accounting',
    type: 'plugin-stdio',
    enabled: true,
    category: ['water'],
    attributes: {},
    provides: { requests: [], notifications: [] },
    requires: [],
    ui: {
      views: [
        {
          id: 'llm-settings', title: 'Water 模型', icon: '🧠',
          component: 'water/WaterLlmSettingsView.vue',
          singleton: true, closable: true, defaultTarget: 'left', showHeader: true,
          headerActions: [
            { id: 'new', icon: '＋', tooltip: '新增 Provider' },
            { id: 'refresh', icon: '↻', tooltip: '刷新' },
          ],
        },
        {
          id: 'provider-detail',
          title: 'Provider 详情',
          component: 'water/WaterProviderDetailView.vue',
          singleton: false, closable: true, defaultTarget: 'main',
          showHeader: true,
        },
        {
          id: 'provider-edit-dialog', title: '配置 Provider',
          component: 'water/ProviderEditDialog.vue',
          singleton: true, closable: true, defaultTarget: 'dialog',
          dialog: { width: '520px', closeOnOverlay: false },
          showHeader: true,
        },
      ],
      leftIconBar: {
        top: [{ icon: '🧠', title: 'Water 模型', action: 'view:#water-llm/llm-settings', order: 41 }],
      },
      // component 型 page 域样例（未公开的设计文档 §3.3 渲染批）：view 引用本插件
      // 上方 ui.views 已声明的 component 视图全名——mock/e2e 下设置页右栏经 viewRegistry
      // 解析出 WaterLlmSettingsView 实际渲染（wujie 形态样例见 #plugin-ai-claude）
      settings: [
        {
          id: 'llm-page',
          label: 'Water 模型页面',
          icon: '🧠',
          order: 1,
          view: '#water-llm/llm-settings',
          keywords: ['模型页面'],
        },
      ],
    },
  })
  // UI 贡献点迁移批 3：#water-memory 记忆面板+编辑弹窗经 manifest 贡献（镜像
  // melon-plugins/water-memory/manifest.json 的 ui 节；宿主 config 已删静态条目）
  mockPlugins.set('#water-memory', {
    id: '#water-memory',
    state: 'Running',
    name: 'Water Memory',
    version: '0.1.0',
    description: 'Water stateful knowledge: memory CRUD (user/feedback/project/reference) + keyword recall; memory_save tool injected via #water-tools',
    type: 'plugin-stdio',
    enabled: true,
    category: ['water'],
    attributes: {},
    provides: { requests: [], notifications: [] },
    requires: [],
    ui: {
      views: [
        {
          id: 'memory-panel', title: 'Water 记忆', icon: '📒',
          component: 'water/WaterMemoryView.vue',
          singleton: true, closable: true, defaultTarget: 'left', showHeader: true,
          headerActions: [
            { id: 'new', icon: '＋', tooltip: '新增记忆' },
            { id: 'refresh', icon: '↻', tooltip: '刷新' },
          ],
        },
        {
          id: 'memory-detail',
          title: '记忆详情',
          component: 'water/WaterMemoryDetailView.vue',
          singleton: false, closable: true, defaultTarget: 'main',
          showHeader: true,
        },
        {
          id: 'memory-edit-dialog', title: '编辑记忆',
          component: 'water/MemoryEditDialog.vue',
          singleton: true, closable: true, defaultTarget: 'dialog',
          dialog: { width: '520px', closeOnOverlay: false },
          showHeader: true,
        },
      ],
      leftIconBar: {
        top: [{ icon: '📒', title: 'Water 记忆', action: 'view:#water-memory/memory-panel', order: 42 }],
      },
    },
  })
  // UI 贡献点迁移批 4a：#water-skills 技能目录面板经 manifest 贡献（镜像
  // melon-plugins/water-skills/manifest.json 的 ui 节；只读面板）
  mockPlugins.set('#water-skills', {
    id: '#water-skills',
    state: 'Running',
    name: 'Water Skills',
    version: '0.1.0',
    description: 'Water instruction capabilities: builtin + project skill catalog, on-demand load; skill_use tool injected via #water-tools',
    type: 'plugin-stdio',
    enabled: true,
    category: ['water'],
    attributes: {},
    provides: { requests: [], notifications: [] },
    requires: [],
    ui: {
      views: [
        {
          id: 'skills-panel',
          title: 'Water 技能',
          icon: '⚡',
          component: 'water/WaterSkillsView.vue',
          singleton: true,
          closable: true,
          defaultTarget: 'left',
          showHeader: true,
          headerActions: [
            { id: 'refresh', icon: '↻', tooltip: '刷新' },
          ],
        },
        {
          id: 'skill-detail',
          title: '技能详情',
          component: 'water/WaterSkillDetailView.vue',
          singleton: false,
          closable: true,
          defaultTarget: 'main',
          showHeader: true,
        },
      ],
      leftIconBar: {
        top: [{ icon: '⚡', title: 'Water 技能', action: 'view:#water-skills/skills-panel', order: 44 }],
      },
    },
  })
  // 守卫授权面板（M4 复评波次二审批即授权撤销面：镜像 melon-plugins/
  // water-guard/manifest.json 的 ui 节）
  mockPlugins.set('#water-guard', {
    id: '#water-guard',
    state: 'Running',
    name: 'Water Guard',
    version: '0.1.0',
    description: '审批与策略信任域：evaluate 决策 + 规则引擎（用户/项目/会话三层）+ 审批即授权',
    type: 'plugin-stdio',
    enabled: true,
    category: ['water'],
    attributes: {},
    provides: { requests: [], notifications: [] },
    requires: [],
    ui: {
      views: [
        {
          id: 'guard-rules',
          title: '守卫授权',
          icon: '🛡',
          component: 'water/GuardRulesView.vue',
          singleton: true,
          closable: true,
          defaultTarget: 'left',
          showHeader: true,
          headerActions: [
            { id: 'refresh', icon: '↻', tooltip: '刷新' },
          ],
        },
      ],
      leftIconBar: {
        top: [{ icon: '🛡', title: '守卫授权', action: 'view:#water-guard/guard-rules', order: 47 }],
      },
    },
  })
  // UI 贡献点迁移批 4a：#water-agent 注册表面板经 manifest 贡献（镜像
  // melon-plugins/water-agent/manifest.json 的 ui 节；只读面板）
  mockPlugins.set('#water-agent', {
    id: '#water-agent',
    state: 'Running',
    name: 'Water Agent',
    version: '0.2.0',
    description: 'Water agent thin loop: turn state machine, dual-loop, breaker, subagents, Item emission + private tools (task/memory/skill)',
    type: 'plugin-stdio',
    enabled: true,
    category: ['water'],
    attributes: {},
    provides: { requests: [], notifications: [] },
    requires: [],
    ui: {
      views: [
        {
          id: 'agent-panel',
          title: 'Water Agent',
          icon: '🤖',
          component: 'water/WaterAgentView.vue',
          singleton: true,
          closable: true,
          defaultTarget: 'left',
          showHeader: true,
          headerActions: [
            { id: 'refresh', icon: '↻', tooltip: '刷新' },
            { id: 'open-settings', icon: '⚙', tooltip: '运行参数' },
          ],
        },
        {
          id: 'agent-detail',
          title: 'Agent 详情',
          component: 'water/WaterAgentDetailView.vue',
          singleton: false,
          closable: true,
          defaultTarget: 'main',
          showHeader: true,
        },
        {
          id: 'agent-settings',
          title: 'Agent 运行参数',
          component: 'water/WaterAgentSettingsView.vue',
          singleton: true,
          closable: true,
          defaultTarget: 'main',
          showHeader: true,
        },
      ],
      leftIconBar: {
        top: [{ icon: '🤖', title: 'Water Agent', action: 'view:#water-agent/agent-panel', order: 45 }],
      },
    },
  })
  // UI 贡献点迁移批 4b：#water-tools 工具注册表面板+编辑弹窗经 manifest 贡献（镜像
  // melon-plugins/water-tools/manifest.json 的 ui 节；custom 组 CRUD）
  mockPlugins.set('#water-tools', {
    id: '#water-tools',
    state: 'Running',
    name: 'Water Tools',
    version: '0.1.0',
    description: 'Water tool registry (builtin + injected), guard delegation chain, execution semantics (write serialization / checkpoint), #core-* bridge',
    type: 'plugin-stdio',
    enabled: true,
    category: ['water'],
    attributes: {},
    provides: { requests: [], notifications: [] },
    requires: [],
    ui: {
      views: [
        {
          id: 'tools-panel',
          title: 'Water 工具',
          icon: '🛠️',
          component: 'water/WaterToolsView.vue',
          singleton: true,
          closable: true,
          defaultTarget: 'left',
          showHeader: true,
          headerActions: [
            { id: 'new', icon: '＋', tooltip: '新增工具' },
            { id: 'refresh', icon: '↻', tooltip: '刷新' },
          ],
        },
        {
          id: 'tool-detail',
          title: '工具详情',
          component: 'water/WaterToolDetailView.vue',
          singleton: false, closable: true, defaultTarget: 'main',
          showHeader: true,
        },
        {
          id: 'tool-edit-dialog', title: '编辑工具',
          component: 'water/ToolEditDialog.vue',
          singleton: true, closable: true, defaultTarget: 'dialog',
          dialog: { width: '520px', closeOnOverlay: false },
          showHeader: true,
        },
      ],
      leftIconBar: {
        top: [{ icon: '🛠️', title: 'Water 工具', action: 'view:#water-tools/tools-panel', order: 46 }],
      },
    },
  })
  mockPlugins.set('#plugin-demo-stopped', {
    id: '#plugin-demo-stopped',
    state: 'Stopped',
    name: 'Demo Stopped',
    version: '0.0.1',
    description: '演示用外部插件（停止态）',
    type: 'plugin-stdio',
    enabled: true,
    category: ['demo'],
    attributes: {},
    provides: { requests: [], notifications: [] },
    requires: [],
  })
}

seedPlugins()

// ── stateChanged 订阅（client.ts 在 Mock 模式下桥接到 dispatchNotification）──

type PluginStateParams = { id: string; state: string }
const mockPluginStateCallbacks = new Set<(params: PluginStateParams) => void>()

/** 订阅 Mock 插件状态变更（mock/index.ts 桥接到 plugin/stateChanged 通知） */
export function subscribeMockPluginState(
  callback: (params: PluginStateParams) => void,
): () => void {
  mockPluginStateCallbacks.add(callback)
  return () => mockPluginStateCallbacks.delete(callback)
}

function emitStateChanged(id: string, state: string): void {
  for (const cb of mockPluginStateCallbacks) {
    cb({ id, state })
  }
}

// ── 内部工具 ──

function err(code: number, message: string) {
  return { error: { code, message } }
}

/** 设置状态并广播 plugin/stateChanged */
function setState(p: PluginInfo, state: string): void {
  p.state = state
  emitStateChanged(p.id, state)
}

// ── 处理器 ──

export function listInstalledMock(): PluginInfo[] {
  // 返回深拷贝，避免视图层直接改到 mock 仓库内部状态
  const list = [...mockPlugins.values()].map((p) => JSON.parse(JSON.stringify(p)))
  // ID 冲突演示条目（安装即信任 2026-10-19：同名不拒载——面板提示可见）
  list.push({
    id: '#demo-conflict', state: 'Conflict', conflictSource: 'C:/plugins/dup-copy',
    name: '（与已注册插件同名）', type: 'plugin-stdio', enabled: true,
    description: '该目录插件与已注册实体 ID 同名，未装载（先到者生效）——检查是否装错或改名',
  } as any)
  return list
}

export function infoMock(params: any): PluginInfo | { error: { code: number; message: string } } {
  const p = mockPlugins.get(params?.id)
  if (!p) return err(-32001, `TargetNotFound: plugin not found: ${params?.id}`)
  return JSON.parse(JSON.stringify(p))
}

export function startMock(params: any) {
  const p = mockPlugins.get(params?.id)
  if (!p) return err(-32001, `plugin not found: ${params?.id}`)
  if (!p.enabled) return err(-32602, `plugin ${p.id} is disabled; please enable it first`)
  if (p.state !== 'Running') setState(p, 'Running')
  return {}
}

export function stopMock(params: any) {
  const p = mockPlugins.get(params?.id)
  if (!p) return err(-32001, `plugin not found: ${params?.id}`)
  // 对齐后端：对已 Stopped 的插件 stop 报错（非幂等静默成功）
  if (p.state === 'Stopped') return err(-32001, 'plugin already stopped')
  setState(p, 'Stopped')
  return {}
}

export function restartMock(params: any) {
  const p = mockPlugins.get(params?.id)
  if (!p) return err(-32001, `plugin not found: ${params?.id}`)
  // 对齐后端 restart_plugin（orchestrator.rs:694-753）：
  // 内部插件同样允许 restart（stop→rebuild→start，无 internal 守卫）；
  // 内部 stop 不经编排层 emit，只在结束时推一次 Running
  setState(p, 'Running')
  return {}
}

let scanConsumed = false

export function scanMock(): ScanResult {
  // 幂等：仅首次 scan 发现新插件
  if (scanConsumed) return { loaded: [], failed: [] }
  scanConsumed = true

  const newcomer: PluginInfo = {
    id: '#plugin-newcomer',
    state: 'Running',
    name: 'Newcomer Demo',
    version: '1.0.0',
    description: '扫描新发现的演示插件',
    type: 'plugin-stdio',
    enabled: true,
    category: ['demo'],
    attributes: {},
    provides: { requests: [], notifications: [] },
    requires: [],
    ui: {
      views: [
        {
          id: 'newcomer-panel',
          title: 'Newcomer',
          icon: 'codicon-gift',
          url: 'https://example.com/newcomer',
          defaultTarget: 'right',
          singleton: true,
        },
      ],
      rightIconBar: {
        top: [
          {
            icon: 'codicon-gift',
            title: 'Newcomer',
            action: 'view:#plugin-newcomer/newcomer-panel',
            order: 99,
          },
        ],
      },
    },
  }
  mockPlugins.set(newcomer.id, newcomer)
  emitStateChanged(newcomer.id, 'Running')
  return { loaded: [newcomer.id], failed: [] }
}

export function unloadMock(params: any) {
  const id = params?.id
  const p = mockPlugins.get(id)
  if (!p) return err(-32001, `plugin not found: ${id}`)
  mockPlugins.delete(id)
  emitStateChanged(id, 'Unloaded')
  return {}
}

export function setEnabledMock(params: any) {
  const id = params?.id
  const enabled = params?.enabled
  if (typeof id !== 'string' || typeof enabled !== 'boolean') {
    return err(-32602, '缺少合法的 id 或 enabled 参数')
  }
  const p = mockPlugins.get(id)
  if (!p) return err(-32001, `plugin not found: ${id}`)
  if (p.type === 'internal') return err(-32602, '内部插件不允许停用')
  p.enabled = enabled
  if (enabled) {
    if (p.state !== 'Running') setState(p, 'Running')
    else emitStateChanged(p.id, p.state)
  } else {
    if (p.state !== 'Stopped') setState(p, 'Stopped')
    else emitStateChanged(p.id, p.state)
  }
  return {}
}

// ── 受控辅助（阶段 12B/12C：market 安装/卸载联动已安装状态）──

/**
 * 插入或更新一个 mock 已装插件并广播 plugin/stateChanged。
 * 供 mock/market.ts 安装剧本在 done 前联动已安装清单（已安装 Tab 同步出现卡片），
 * 也供单测/e2e 受控地构造已装状态。入参深拷贝，调用方后续修改不影响仓库。
 */
export function upsertMockPlugin(p: PluginInfo): void {
  mockPlugins.set(p.id, JSON.parse(JSON.stringify(p)))
  emitStateChanged(p.id, p.state)
}

/** 移除一个 mock 已装插件并广播 Unloaded（供 mock/market.ts uninstallMock 联动） */
export function removeMockPlugin(id: string): void {
  if (mockPlugins.delete(id)) {
    emitStateChanged(id, 'Unloaded')
  }
}

/** 读取 mock 已装插件仓库快照（深拷贝，key = 插件 id；market/list 合成 installed 用） */
export function getMockPlugins(): Record<string, PluginInfo> {
  const out: Record<string, PluginInfo> = {}
  for (const [id, p] of mockPlugins) out[id] = JSON.parse(JSON.stringify(p))
  return out
}
