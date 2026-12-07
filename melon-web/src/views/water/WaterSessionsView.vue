<template>
  <div class="water-sessions-view">
    <!-- 会话级操作错误提示（new/open），点击清除 -->
    <div v-if="opError" class="ws-error" @click="opError = ''">{{ opError }}</div>
    <button class="ws-new" @click="onNewSession">＋ 新建会话</button>

    <div class="ws-search"><input v-model.trim="search" type="text" placeholder="搜索会话…" /></div>
    <div class="sessions-list" @contextmenu.self.prevent="onBlankContextMenu">
      <!-- 草稿会话（懒创建）：未发送的临时行——不入 sessions（仅真实会话），随
           draftSession 生灭；点击聚焦草稿 tab（发送后才 materialize 成真实会话） -->
      <div
        v-if="water.draftSession.value"
        class="session-item ws-draft"
        :class="{ current: water.activeSessionId.value === water.DRAFT_ID }"
        title="新会话（未发送，关闭即丢弃）"
        @click="focusDraft"
      >
        <span class="ws-draft-badge">✎</span>
        <span class="ws-draft-label">新会话 · 未发送</span>
      </div>
      <!-- 全部模式：按目录分组（组头可折叠，状态记忆 localStorage）+ 单行会话项 -->
      <template v-if="water.sessionScope.value === 'all'">
        <div v-for="g in groupedSessions" :key="g.key" class="sgroup">
          <button
            class="sgroup-head"
            :class="{ current: isCurrentGroup(g.key) }"
            type="button"
            :title="g.key || '无目录会话'"
            :aria-expanded="!collapsedGroups.has(g.key)"
            @click="toggleGroup(g.key)"
          >
            <span class="sgroup-arrow" :class="{ collapsed: collapsedGroups.has(g.key) }">▶</span>
            <span class="sgroup-icon" aria-hidden="true">▦</span>
            <span class="sgroup-name">{{ g.name }}</span>
            <span class="sgroup-count">{{ g.sessions.length }}</span>
            <!-- 组头直创（hover 显形）：＋ 在此项目新建会话；组头点击是折叠，
                 stopPropagation 防误触；无目录组不渲染（标题栏＋新建即无目录） -->
            <span
              v-if="g.key"
              class="sgroup-add"
              role="button"
              tabindex="0"
              title="在此项目新建会话"
              @click.stop="onNewInGroup(g)"
              @keydown.enter.prevent="onNewInGroup(g)"
            >＋</span>
          </button>
          <div
            class="sgroup-items"
            :class="{ collapsed: collapsedGroups.has(g.key) }"
            :aria-hidden="collapsedGroups.has(g.key)"
          >
            <div class="sgroup-items-inner">
              <div
                v-for="s in g.sessions"
                :key="s.sessionId"
                class="session-item"
                :class="{ opened: water.openedSessionIds.value.has(s.sessionId), current: water.activeSessionId.value === s.sessionId }"
                :title="s.title"
                @click="open(s.sessionId)"
                @contextmenu.prevent="onContextMenu($event, s.sessionId)"
              >
                <SessionRowContent :s="s" />
              </div>
            </div>
          </div>
        </div>
      </template>
      <!-- 本项目模式：同款单行会话项 -->
      <template v-else>
        <div
          v-for="s in filteredSessions"
          :key="s.sessionId"
          class="session-item"
          :class="{ opened: water.openedSessionIds.value.has(s.sessionId), current: water.activeSessionId.value === s.sessionId }"
          :title="s.title"
          @click="open(s.sessionId)"
          @contextmenu.prevent="onContextMenu($event, s.sessionId)"
        >
          <SessionRowContent :s="s" />
        </div>
      </template>
      <div v-if="listLoading" class="empty">会话列表加载中…</div>
      <div v-else-if="noWorkspaceProjectMode && !sortedSessions.length" class="empty">
        未打开工作区——打开项目后显示本项目的会话，<br />或用标题栏开关切到「全部会话」
      </div>
      <div v-else-if="!sortedSessions.length" class="empty">暂无会话，点击标题栏 ➕ 新建</div>
      <div v-else-if="!filteredSessions.length" class="empty">无匹配「{{ search }}」的会话</div>
    </div>
    <!-- 统一右键菜单（phase15）：三项全为声明命令，无动态项 -->
  </div>
</template>

<script setup lang="ts">
// Water 会话列表侧栏（left panel，singleton）
//
// 头部「新建」按钮由 PanelContainer 的 headerActions 渲染（views.json water-sessions.headerActions），
// 点击 -> PanelContainer 派发 panel-action{viewId:'water-sessions', actionId:'new-session'} -> 本组件 onNewSession。
// （与 AiSessionsView 同一机制：useEventBus 的 onPanelAction，按 viewId+actionId 过滤；
//   views.json 里的 event 字段 "water:new-session" 不参与派发。）
// 右键会话项（phase15 统一菜单 → 批1 UI 贡献迁移）：重命名/分叉/删除三项由
// #water-session manifest ui.contextMenus 贡献（命令交互经 §4.4 confirm/prompt 声明），
// args 契约 { sessionId, title }（title 供 ${context.title} 模板预填/文案）。
// 懒加载：onMounted 时才 refreshSessions（workspace/opened 只 setRootPath，不拉列表）。
// 工作会话模式：视图开关（本项目/全部——localStorage 持久化）；全部视图按会话
// rootPath 分组（无目录会话独立分组）；新建会话可设目录（跟随工作区/指定/无目录）。

import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useWater } from '@/composables/useWater'
import { onPanelAction } from '@/composables/useEventBus'
import { openMenu } from '@/composables/useContextMenuService'
// waterApi import 随 workspaceFreeAgentId 盲猜逻辑删除（本 PR）；SessionRow 为 origin/main 新增
import SessionRowContent from './components/SessionRow.vue'

const water = useWater()
water.ensureSubscribed()

const listLoading = ref(true)
const opError = ref('')
const search = ref('')

// ── 视图开关（本项目/全部）──开关在面板 headerActions（views.json 声明
// checked: waterSessionScope == '…' 表达式）：状态单源于本视图 → setContext
// 上行 → PanelContainer 求值高亮（ProjectPanel show-hidden 同款模式）；
// 点击经 panel-action 派发回落本组件
import { setContext } from '@/composables/useContextKeys'
watch(water.sessionScope, (v) => setContext('waterSessionScope', v), { immediate: true })

async function onScope(scope: 'project' | 'all') {
  if (water.sessionScope.value === scope) return
  water.setSessionScope(scope)
  listLoading.value = true
  try {
    await water.refreshSessions()
    // 范围换则审批面也换（全部模式跨项目补拉——useWater.refreshPendingApprovals）
    void water.refreshPendingApprovals()
  } catch (e: any) {
    opError.value = e?.message ?? '会话列表加载失败'
  } finally {
    listLoading.value = false
  }
}

// ── 分组折叠（全部模式）：状态记忆 localStorage（组 key=rootPath）──
const collapsedGroups = ref<Set<string>>(
  new Set(JSON.parse(localStorage.getItem('water:collapsedGroups') ?? '[]')),
)
function toggleGroup(key: string) {
  const next = new Set(collapsedGroups.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  collapsedGroups.value = next
  localStorage.setItem('water:collapsedGroups', JSON.stringify([...next]))
}

/** 空态分叉：本项目模式未开工作区（新语义 §5.3 订阅 rootPath='' 仅无目录会话——
 *  有无目录会话照常显示；仅列表为空时给专属提示，区别于真无会话） */
const noWorkspaceProjectMode = computed(
  () => water.sessionScope.value === 'project' && !water.rootPath.value,
)

/** 组名：目录尾段（项目名）；空目录=「无目录」 */
function groupName(root: string): string {
  if (!root) return '无目录'
  const parts = root.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || root
}

/** 当前项目组提示（未公开的设计文档 §3.1）：仅非空完整路径与当前工作区相等才算；
 *  空 rootPath/「无目录」组不得误标（禁止按显示名判定——同名不同路径只高亮当前组） */
function isCurrentGroup(key: string): boolean {
  return !!key && !!water.rootPath.value && key === water.rootPath.value
}

/** 全部视图分组：按 rootPath 聚合，组间按组内最新活跃倒序（搜索过滤先于分组） */
const groupedSessions = computed(() => {
  const q = search.value.toLowerCase()
  const list = sortedSessions.value.filter((s) => !q || s.title.toLowerCase().includes(q))
  const groups = new Map<string, typeof list>()
  for (const s of list) {
    const g = groups.get(s.rootPath) ?? []
    g.push(s)
    groups.set(s.rootPath, g)
  }
  return [...groups.entries()]
    .map(([root, sessions]) => ({
      key: root,
      name: groupName(root),
      latest: sessions[0]?.lastActiveAt ?? 0,
      sessions,
    }))
    .sort((a, b) => b.latest - a.latest)
})

// ── 新建会话（懒创建草稿）──
// 零 RPC：点「新建」只置本地草稿（useWater.startDraft），真实会话在首次发送时
// materialize（session/new + submit）；未发送关闭草稿 tab 即丢弃——不再产生空会话。
// 本项目模式 + 已开工作区 → 草稿目录=当前工作区快照；全部会话模式 / 未开工作区
// → 无目录（agent 出厂缺省 orchestrator，对话型 requiresWorkspace=false——协调者
// 按提问特点分流，办公类才建议切 office）。
// 目录/agent/姿态/模型在草稿期可改（Composer 目录 pill 草稿态 + 各 pill 本地落草稿）。
function onNewSession() {
  water.startDraft({
    rootPath: water.sessionScope.value === 'all' || !water.rootPath.value
      ? '' // 无目录
      : water.rootPath.value, // 本项目模式：当前工作区快照（草稿持有显式路径）
  })
}

// 全部模式组头＋：草稿目录=该组项目（跨项目会话消费已被全部模式验证——agent 以
// 会话 meta rootPath 执行，与 IDE 打开的工作区无关）。无目录组不走此入口。
function onNewInGroup(g: { key: string }) {
  if (!g.key) return
  water.startDraft({ rootPath: g.key })
}

/** 点击草稿临时行：聚焦草稿 tab（startDraft 对已存在草稿仅聚焦，不覆盖已改选择） */
function focusDraft() {
  if (water.draftSession.value) water.startDraft({ rootPath: water.draftSession.value.rootPath })
}

// 搜索：本地 title 过滤（后端 session/search 为 P1——P2 契约已留位）
const filteredSessions = computed(() => {
  const q = search.value.toLowerCase()
  if (!q) return sortedSessions.value
  return sortedSessions.value.filter((s) => s.title.toLowerCase().includes(q))
})
const sortedSessions = computed(() =>
  [...water.sessions.value].sort((a, b) => b.lastActiveAt - a.lastActiveAt),
)



function open(sessionId: string) {
  water.openSessionTab(sessionId)
}

/** 右键会话项：菜单项与命令交互全由 #water-session manifest 贡献（批1 迁移）；
 *  本组件只负责命中上下文——args 携带 title 供 ${context.title} 模板
 *  （rename 预填defaultValue / 弹窗文案插值），插件侧方法经 context.sessionId 定位 */
function onContextMenu(e: MouseEvent, sessionId: string) {
  const target = water.sessions.value.find((s) => s.sessionId === sessionId)
  openMenu({
    x: e.clientX,
    y: e.clientY,
    locationId: 'view/water-sessions/item/context',
    args: { sessionId, title: target?.title ?? sessionId },
  })
}

/** 列表空白区右键 → framework 三态（.self 与会话项右键配对）；
 *  v1 view/water-sessions/context 无静态项 → 空菜单抑制（右键无反应） */
function onBlankContextMenu(e: MouseEvent) {
  openMenu({
    x: e.clientX,
    y: e.clientY,
    locationId: 'view/water-sessions/context',
    args: {},
  })
}

let offPanel: (() => void) | null = null

onMounted(async () => {
  try {
    await water.refreshSessions()
  } catch (e: any) {
    opError.value = e?.message ?? '会话列表加载失败'
  } finally {
    listLoading.value = false
  }
  offPanel = onPanelAction((p) => {
    if (p.viewId !== 'water-sessions') return
    if (p.actionId === 'new-session') onNewSession()
    else if (p.actionId === 'scope-project') void onScope('project')
    else if (p.actionId === 'scope-all') void onScope('all')
  })
})

onUnmounted(() => {
  offPanel?.()
  offPanel = null
})

</script>

<style scoped>
/* 对齐 AiSessionsView：父容器 .panel-body 非 flex，用 height:100% 撑满再内部 flex 分配 */
.water-sessions-view {
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-dark);
}

.ws-error {
  padding: 4px 6px;
  background: rgba(220, 80, 80, 0.12);
  border-left: 3px solid #dc5050;
  font-size: 11px;
  color: var(--text-bright);
  cursor: pointer;
  line-height: 1.4;
  word-break: break-all;
  flex-shrink: 0;
}
.ws-error:hover {
  background: rgba(220, 80, 80, 0.2);
}

/* 分组（全部视图） */
.sgroup { margin-bottom: 4px; }
.sgroup-head {
  display: flex;
  align-items: center;
  gap: 6px;
  box-sizing: border-box;
  width: 100%;
  padding: 5px 6px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.sgroup-head:hover { background: var(--bg-medium); }
/* 当前项目组：小面积主题色左条（box-shadow inset 不占布局，箭头/计数位置不变） */
.sgroup-head.current { box-shadow: inset 2px 0 0 var(--accent-orange); }
.sgroup-head:focus-visible { outline: 1px solid var(--accent-blue); outline-offset: -1px; }
.sgroup-arrow { flex: none; color: var(--text-secondary); font-size: 9px; transform: rotate(90deg); transition: transform .16s ease; }
.sgroup-arrow.collapsed { transform: rotate(0deg); }
.sgroup-icon { flex: none; color: var(--accent-orange); font-size: 11px; }
.sgroup-name {
  min-width: 0;
  overflow: hidden;
  color: var(--text-primary);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 组头＋直创（hover 显形沿 .cp-acts 先例；组头点击是折叠——交互靠 stopPropagation 隔离） */
.sgroup-add { flex: none; padding: 0 5px; border-radius: 4px; color: var(--text-secondary); font-size: 12px; cursor: pointer; visibility: hidden; }
.sgroup-head:hover .sgroup-add, .sgroup-add:focus-visible { visibility: visible; }
.sgroup-add:hover { color: var(--accent-blue); }
.sgroup-count {
  flex-shrink: 0;
  margin-left: auto;
  padding: 0 5px;
  border-radius: 7px;
  background: var(--bg-light);
  color: var(--text-secondary);
  font-size: 10px;
}
.sgroup-items { display: grid; grid-template-rows: 1fr; transition: grid-template-rows .16s ease; }
.sgroup-items.collapsed { grid-template-rows: 0fr; }
.sgroup-items-inner { min-height: 0; overflow: hidden; }
@media (prefers-reduced-motion: reduce) {
  .sgroup-arrow, .sgroup-items { transition: none; }
}

.ws-search { padding: 0 8px 8px; }
.ws-search input { width: 100%; box-sizing: border-box; background: var(--bg-darkest);
  border: 1px solid var(--border-color); border-radius: 5px; padding: 5px 8px;
  color: var(--text-primary); font: inherit; font-size: 12px; outline: none; }
.ws-search input:focus { border-color: var(--accent-blue); }
.ws-search input::placeholder { color: var(--text-secondary); }
.ws-new {
  margin: 6px;
  padding: 5px;
  border-radius: 4px;
  border: 1px dashed var(--border-color);
  background: none;
  color: var(--text-primary);
  cursor: pointer;
  font-size: 12px;
  flex-shrink: 0;
}
.ws-new:hover {
  background: var(--bg-medium);
}

.sessions-list {
  flex: 1;
  overflow-y: auto;
  padding: 0 4px 6px;
}

.session-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 6px 3px 8px;
  border-radius: 4px;
  cursor: pointer;
  border-left: 3px solid transparent;
}
.session-item:hover {
  background: var(--bg-medium);
}
/* 状态语义同 AiSessionsView：opened=main 区有 tab（橙条），current=当前活跃 tab（背景高亮） */
.session-item.opened {
  border-left-color: var(--accent-orange);
}
.session-item.current {
  background: var(--bg-medium);
}

/* 草稿临时行：虚线左条 + 次级文字，与真实会话行视觉区分（未发送 = 未创建） */
.session-item.ws-draft {
  border-left: 3px dashed var(--border-color);
  color: var(--text-secondary);
  font-style: italic;
  margin-bottom: 2px;
}
.session-item.ws-draft.current {
  background: var(--bg-medium);
  border-left-color: var(--accent-orange);
}
.ws-draft-badge { flex: none; font-size: 11px; font-style: normal; }
.ws-draft-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}


.empty {
  padding: 16px 8px;
  text-align: center;
  color: var(--text-secondary);
  font-size: 12px;
}
</style>
