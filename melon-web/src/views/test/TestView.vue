<template>
  <div class="test-view">
    <!-- 空态 / 检测中 -->
    <div v-if="!rootPath" class="test-empty">未打开工作区</div>
    <div v-else-if="detected === undefined" class="test-empty">
      {{ state.error ? `测试运行器检测失败：${state.error}` : '正在检测测试运行器…' }}
    </div>
    <div v-else-if="detected.runner == null" class="test-empty">
      未检测到测试运行器（Cargo.toml / vitest / .melon/test.json）
    </div>

    <!-- 主布局：toolbar / 套件树+详情 / 原始输出 -->
    <template v-else>
      <!-- toolbar：runner 徽标 + 汇总 chips + 运行状态摘要（操作按钮在面板 headerActions） -->
      <div class="test-toolbar">
        <span class="runner-badge" :title="`检测来源: ${detected.source}`">
          {{ detected.runner }}
        </span>
        <span class="chip chip-passed" title="通过">✓ {{ totals.passed }}</span>
        <span class="chip chip-failed" title="失败">✗ {{ totals.failed }}</span>
        <span class="chip chip-ignored" title="忽略/跳过">○ {{ totals.ignored + totals.skipped }}</span>
        <span class="toolbar-status">
          <template v-if="isRunning">运行中…</template>
          <template v-else-if="runState && runState.runId">
            {{ statusLabel(runState.status) }}<template v-if="runState.durationMs != null"> · {{ runState.durationMs }}ms</template><template v-if="runState.exitCode != null"> · 退出码 {{ runState.exitCode }}</template>
          </template>
        </span>
      </div>

      <!-- 树 + 详情 -->
      <div class="test-main">
        <!-- 左：套件树 -->
        <div class="tree-pane">
          <!-- 运行中：indeterminate 进度条（vitest 无 case 粒度时亦有 spinner 指示） -->
          <div v-if="isRunning" class="test-progress"><div class="test-progress-bar"></div></div>
          <div class="tree-scroll">
            <div v-if="suiteGroups.length === 0" class="tree-empty">
              {{ isRunning ? '运行中…（该运行器无用例粒度，可查看下方原始输出）' : '尚未运行测试' }}
            </div>
            <div v-if="runState?.error" class="tree-error" :title="runState.error">{{ runState.error }}</div>
            <div v-for="group in suiteGroups" :key="group.suite" class="suite-group">
              <div class="suite-header" @click="toggleSuite(group.suite)">
                <span class="suite-caret">{{ isSuiteCollapsed(group.suite) ? '▸' : '▾' }}</span>
                <span class="suite-name">{{ group.suite }}</span>
                <span class="suite-counts">
                  <span v-if="group.counts.passed" class="cnt-passed">{{ group.counts.passed }}✓</span>
                  <span v-if="group.counts.failed" class="cnt-failed">{{ group.counts.failed }}✗</span>
                  <span v-if="group.counts.ignored" class="cnt-ignored">{{ group.counts.ignored }}○</span>
                </span>
              </div>
              <div v-show="!isSuiteCollapsed(group.suite)" class="suite-cases">
                <div
                  v-for="c in group.cases"
                  :key="`${c.suite}::${c.name}`"
                  class="case-row"
                  :class="{ selected: selectedKey === caseKeyOf(c) }"
                  @click="selectCase(c)"
                >
                  <span class="case-icon" :class="`case-${c.status}`">{{ caseIcon(c.status) }}</span>
                  <span class="case-name">{{ c.name }}</span>
                  <span v-if="c.durationMs != null" class="case-duration">{{ c.durationMs }}ms</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 右：详情区 -->
        <div class="detail-pane">
          <template v-if="selectedCase">
            <div class="detail-header">
              <div class="detail-title">{{ selectedCase.name }}</div>
              <div class="detail-meta">
                <span :class="`case-${selectedCase.status}`">{{ statusLabel(selectedCase.status) }}</span>
                <span v-if="selectedCase.durationMs != null">（{{ selectedCase.durationMs }}ms）</span>
                <span class="detail-suite">{{ selectedCase.suite }}</span>
              </div>
            </div>
            <div class="detail-body">
              <pre v-if="selectedCase.message" class="detail-message"><TraceLinkText
                :text="selectedCase.message"
                :cache-key="`test-case-${selectedKey}`"
                :candidate-roots="candidateRoots"
              /></pre>
              <div v-else class="detail-no-message">（无失败详情）</div>
              <div v-if="selectedCase.location" class="detail-location">
                位置: {{ selectedCase.location.path }}<template v-if="selectedCase.location.line">:{{ selectedCase.location.line }}</template>
              </div>
            </div>
          </template>
          <div v-else class="detail-empty">点击用例查看详情</div>
        </div>
      </div>

      <!-- 底部：原始输出（可折叠；stderr 红染；距底 <20px 自动跟随） -->
      <div class="raw-section">
        <div class="raw-header" @click="rawOpen = !rawOpen">
          <span class="suite-caret">{{ rawOpen ? '▾' : '▸' }}</span>
          <span class="raw-title">原始输出</span>
          <span class="raw-count">{{ rawLines.length }} 行</span>
        </div>
        <div v-show="rawOpen" ref="rawScroll" class="raw-content" @scroll="onRawScroll">
          <div
            v-for="line in rawLines"
            :key="line.id"
            class="raw-line"
            :class="`raw-${line.stream}`"
          >{{ line.text }}</div>
          <div v-if="rawLines.length === 0" class="raw-empty">暂无输出</div>
        </div>
      </div>
    </template>
  </div>
</template>

<!-- 测试面板（phase9 未公开的设计文档 §7）：
     toolbar 徽标+汇总 chips / 套件树（suite 分组可折叠+组头计数）/ 失败详情（TraceLinkText
     渲染可点击跳转）/ 原始输出（自动滚底）。操作按钮（运行/重跑失败/停止/清空）在面板
     headerActions，经 panel-action 事件路由到本视图（ProblemsView 同款机制）。 -->
<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useTests, testCaseKey, type TestCaseState } from '@/composables/useTests'
import type { TestRunStatus } from '@/composables/useTests'
import { onPanelAction } from '@/composables/useEventBus'
import { pushNotification } from '@/composables/useNotifications'
import { workspaceApi } from '@/api/workspace'
import TraceLinkText from '@/components/test/TraceLinkText.vue'

const { state, detect, runTests, cancelTests, clearTests, refreshRunning } = useTests()

// ── rootPath 解析（trace 跳转候选根 + 状态分键）──
// 优先 workspace/opened 已设置的 currentRootPath（App.vue 权威分发），
// 视图先于工作区打开/刷新恢复时走 getInfo 兜底（OutputView 同款）。
const rootPath = ref('')
watch(
  () => state.currentRootPath,
  (rp) => {
    if (rp) rootPath.value = rp
  },
  { immediate: true },
)

const runState = computed(() => (rootPath.value ? state.runs.get(rootPath.value) : undefined))
const detected = computed(() => runState.value?.detected)
const isRunning = computed(() => runState.value?.status === 'running')
const totals = computed(
  () => runState.value?.totals ?? { passed: 0, failed: 0, ignored: 0, skipped: 0 },
)
const rawLines = computed(() => runState.value?.rawLines ?? [])
/** trace 解析候选根：当前工作区根 */
const candidateRoots = computed(() => (rootPath.value ? [rootPath.value] : []))

// ── 套件树（suite 分组派生，不另存树）──

interface SuiteGroup {
  suite: string
  cases: TestCaseState[]
  counts: { passed: number; failed: number; ignored: number }
}

const suiteGroups = computed<SuiteGroup[]>(() => {
  if (!runState.value) return []
  const bySuite = new Map<string, TestCaseState[]>()
  for (const c of runState.value.cases.values()) {
    const list = bySuite.get(c.suite)
    if (list) list.push(c)
    else bySuite.set(c.suite, [c])
  }
  const groups: SuiteGroup[] = []
  for (const [suite, cases] of bySuite) {
    const counts = { passed: 0, failed: 0, ignored: 0 }
    for (const c of cases) {
      if (c.status === 'passed') counts.passed++
      else if (c.status === 'failed') counts.failed++
      else counts.ignored++
    }
    groups.push({ suite, cases, counts })
  }
  return groups
})

/** 折叠默认策略：运行中套件展开显示流式；runFinished 后全绿套件折叠、含失败套件保持展开 */
const collapsedSuites = ref<Record<string, boolean>>({})

function isSuiteCollapsed(suite: string): boolean {
  return !!collapsedSuites.value[suite]
}

function toggleSuite(suite: string): void {
  collapsedSuites.value[suite] = !collapsedSuites.value[suite]
}

// runStarted（runId 变化）→ 重置折叠与选中（新一轮清旧树）
watch(
  () => runState.value?.runId,
  (newId, oldId) => {
    if (newId !== oldId) {
      collapsedSuites.value = {}
      selectedKey.value = ''
    }
  },
)

// status 离开 running（runFinished）→ 全绿套件折叠
watch(
  () => runState.value?.status,
  (newStatus, oldStatus) => {
    if (oldStatus === 'running' && newStatus && newStatus !== 'running') {
      for (const g of suiteGroups.value) {
        collapsedSuites.value[g.suite] = g.counts.failed === 0
      }
    }
  },
)

// ── 用例状态图标 / 文案 ──

const CASE_ICONS: Record<TestCaseState['status'], string> = {
  passed: '●',
  failed: '✖',
  ignored: '○',
  skipped: '○',
}

function caseIcon(status: TestCaseState['status']): string {
  return CASE_ICONS[status] ?? '?'
}

const STATUS_LABELS: Record<string, string> = {
  running: '运行中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
  error: '错误',
  passed: '通过',
  ignored: '忽略',
  skipped: '跳过',
}

function statusLabel(status: TestRunStatus | TestCaseState['status']): string {
  return STATUS_LABELS[status] ?? status
}

// ── 详情区 ──

const selectedKey = ref('')

function caseKeyOf(c: TestCaseState): string {
  return testCaseKey(c.suite, c.name)
}

const selectedCase = computed(() => {
  if (!runState.value || !selectedKey.value) return undefined
  return runState.value.cases.get(selectedKey.value)
})

function selectCase(c: TestCaseState): void {
  selectedKey.value = caseKeyOf(c)
}

// ── 操作（headerActions 经 panel-action 路由）──

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** 生效 runner：运行状态中的 runner 优先（重跑失败语义按本轮 runner），回退 detect 结果 */
const effectiveRunner = computed(() => runState.value?.runner || detected.value?.runner || null)

async function onRun(): Promise<void> {
  // 禁用运行语义以 detected.runner 为准（徽标 null 即禁用；runState.runner 是上一轮运行的
  // 残留记录，不代表当前工作区可用 runner）
  if (!rootPath.value || detected.value?.runner == null) {
    pushNotification('warning', '未检测到测试运行器，无法运行测试', { source: 'test' })
    return
  }
  if (isRunning.value) {
    pushNotification('info', '测试正在运行中', { source: 'test' })
    return
  }
  try {
    await runTests(rootPath.value)
  } catch (e) {
    pushNotification('error', `测试启动失败：${errorMessage(e)}`, { source: 'test' })
  }
}

const failedCases = computed<TestCaseState[]>(() => {
  if (!runState.value) return []
  return Array.from(runState.value.cases.values()).filter((c) => c.status === 'failed')
})

/** 重跑失败：cargo-test→失败用例名；vitest→失败文件（suite=文件路径，去重）；raw→不支持 */
async function onRerunFailed(): Promise<void> {
  const runner = effectiveRunner.value
  if (!rootPath.value || detected.value?.runner == null) {
    pushNotification('warning', '未检测到测试运行器，无法重跑失败', { source: 'test' })
    return
  }
  if (runner === 'raw') {
    pushNotification('warning', '该运行器不支持重跑失败', { source: 'test' })
    return
  }
  if (failedCases.value.length === 0) {
    pushNotification('info', '没有失败的测试用例', { source: 'test' })
    return
  }
  const filters =
    runner === 'cargo-test'
      ? [...new Set(failedCases.value.map((c) => c.name))]
      : [...new Set(failedCases.value.map((c) => c.suite))]
  try {
    await runTests(rootPath.value, filters)
  } catch (e) {
    pushNotification('error', `测试启动失败：${errorMessage(e)}`, { source: 'test' })
  }
}

async function onStop(): Promise<void> {
  const runId = runState.value?.runId
  if (!runId || !isRunning.value) {
    pushNotification('info', '没有运行中的测试', { source: 'test' })
    return
  }
  try {
    await cancelTests(runId)
  } catch (e) {
    pushNotification('error', `停止测试失败：${errorMessage(e)}`, { source: 'test' })
  }
}

function onClear(): void {
  if (rootPath.value) clearTests(rootPath.value)
  selectedKey.value = ''
  collapsedSuites.value = {}
}

// ── 原始输出（自动滚底：距底 <20px 才跟随）──

const rawOpen = ref(true)
const rawScroll = ref<HTMLElement | null>(null)
const rawAutoScroll = ref(true)

function onRawScroll(): void {
  const el = rawScroll.value
  if (!el) return
  rawAutoScroll.value = el.scrollHeight - el.scrollTop - el.clientHeight < 20
}

function scrollRawToBottom(): void {
  if (!rawAutoScroll.value) return
  nextTick(() => {
    const el = rawScroll.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

watch(
  () => [rawLines.value, rawLines.value.length] as const,
  () => scrollRawToBottom(),
)

// ── 挂载 / 卸载 ──

let unsubPanel: (() => void) | null = null

onMounted(() => {
  // header action 接线：viewId=test 的 run / rerun-failed / stop / clear
  unsubPanel = onPanelAction(({ viewId, actionId }) => {
    if (viewId !== 'test') return
    if (actionId === 'run') void onRun()
    else if (actionId === 'rerun-failed') void onRerunFailed()
    else if (actionId === 'stop') void onStop()
    else if (actionId === 'clear') onClear()
  })

  // 重连/刷新恢复：rootPath 就绪后 getRunning 恢复运行中骨架
  if (rootPath.value) {
    void refreshRunning(rootPath.value)
  } else {
    workspaceApi
      .getInfo()
      .then((info) => {
        if (info?.rootPath && !rootPath.value) {
          rootPath.value = info.rootPath
          void refreshRunning(info.rootPath)
          void detect(info.rootPath)
        }
      })
      .catch(() => {})
  }
})

// 工作区切换（视图存活期间）：新 rootPath 恢复运行骨架
watch(rootPath, (rp) => {
  if (rp) void refreshRunning(rp)
})

onUnmounted(() => {
  unsubPanel?.()
})
</script>

<style scoped>
.test-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  background: var(--bg-darkest, #1e1f22);
  font-size: 12px;
  color: var(--text-primary, #d4d4d4);
}

.test-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  color: var(--text-secondary, #9a9a9a);
  line-height: 1.6;
  padding: 0 16px;
  text-align: center;
}

/* ── toolbar ── */
.test-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 8px;
  height: 24px;
  flex-shrink: 0;
  background: var(--bg-dark, #2b2d30);
  border-bottom: 1px solid var(--border-color, #3c3c3c);
}

.runner-badge {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 3px;
  background: var(--bg-lighter, #4a4d4f);
  color: var(--text-bright, #fff);
  font-family: var(--font-mono, monospace);
}

.chip {
  font-size: 11px;
  font-family: var(--font-mono, monospace);
}

.chip-passed { color: #6a9955; }
.chip-failed { color: #f44747; }
.chip-ignored { color: var(--text-secondary, #9a9a9a); }

.toolbar-status {
  margin-left: auto;
  font-size: 11px;
  color: var(--text-secondary, #9a9a9a);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ── 主区：树 + 详情 ── */
.test-main {
  flex: 1;
  display: flex;
  min-height: 0;
}

.tree-pane {
  flex: 1.4;
  display: flex;
  flex-direction: column;
  min-width: 0;
  border-right: 1px solid var(--border-color, #3c3c3c);
}

.test-progress {
  height: 2px;
  flex-shrink: 0;
  background: var(--bg-dark, #2b2d30);
  overflow: hidden;
}

.test-progress-bar {
  height: 100%;
  width: 30%;
  background: var(--accent-blue, #569cd6);
  animation: test-progress-slide 1.2s ease-in-out infinite;
}

@keyframes test-progress-slide {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(433%); }
}

.tree-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 2px 0;
}

/* 深色滚动条（与 OutputView 一致） */
.tree-scroll::-webkit-scrollbar,
.raw-content::-webkit-scrollbar { width: 8px; height: 8px; }
.tree-scroll::-webkit-scrollbar-track,
.raw-content::-webkit-scrollbar-track { background: transparent; }
.tree-scroll::-webkit-scrollbar-thumb,
.raw-content::-webkit-scrollbar-thumb {
  background: var(--bg-lighter, #4a4d4f);
  border-radius: 4px;
}
.tree-scroll::-webkit-scrollbar-thumb:hover,
.raw-content::-webkit-scrollbar-thumb:hover { background: #5a5d5f; }

.tree-empty {
  padding: 10px 8px;
  color: var(--text-secondary, #9a9a9a);
  line-height: 1.6;
}

.tree-error {
  margin: 4px 8px;
  padding: 4px 6px;
  border: 1px solid var(--accent-red, #f44747);
  border-radius: 3px;
  color: var(--accent-red, #f44747);
  white-space: pre-wrap;
  word-break: break-all;
}

.suite-header {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  cursor: pointer;
  user-select: none;
}

.suite-header:hover {
  background: var(--bg-hover, #383a3d);
}

.suite-caret {
  width: 12px;
  color: var(--text-secondary, #9a9a9a);
  flex-shrink: 0;
}

.suite-name {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-weight: 600;
  font-size: 11px;
  color: var(--text-primary, #d4d4d4);
}

.suite-counts {
  display: flex;
  gap: 6px;
  font-size: 11px;
  font-family: var(--font-mono, monospace);
  flex-shrink: 0;
}

.cnt-passed { color: #6a9955; }
.cnt-failed { color: #f44747; }
.cnt-ignored { color: var(--text-secondary, #9a9a9a); }

.suite-cases {
  padding-left: 14px;
}

.case-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 8px;
  cursor: pointer;
  border-radius: 3px;
}

.case-row:hover {
  background: var(--bg-hover, #383a3d);
}

.case-row.selected {
  background: var(--bg-lighter, #4a4d4f);
}

.case-icon {
  width: 14px;
  text-align: center;
  flex-shrink: 0;
}

.case-passed { color: #6a9955; }
.case-failed { color: #f44747; }
.case-ignored, .case-skipped { color: var(--text-secondary, #9a9a9a); }

.case-name {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.case-duration {
  color: var(--text-secondary, #9a9a9a);
  font-size: 11px;
  font-family: var(--font-mono, monospace);
  flex-shrink: 0;
}

/* ── 详情区 ── */
.detail-pane {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.detail-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  color: var(--text-secondary, #9a9a9a);
}

.detail-header {
  padding: 6px 10px 4px;
  border-bottom: 1px solid var(--border-color, #3c3c3c);
  flex-shrink: 0;
}

.detail-title {
  font-weight: 600;
  word-break: break-all;
  line-height: 1.4;
}

.detail-meta {
  display: flex;
  align-items: baseline;
  gap: 6px;
  margin-top: 2px;
  font-size: 11px;
  color: var(--text-secondary, #9a9a9a);
}

.detail-suite {
  margin-left: auto;
  font-size: 11px;
  font-family: var(--font-mono, monospace);
  color: var(--text-secondary, #9a9a9a);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.detail-body {
  flex: 1;
  overflow-y: auto;
  padding: 8px 10px;
  min-height: 0;
}

.detail-message {
  margin: 0;
  padding: 6px 8px;
  background: var(--bg-dark, #2b2d30);
  border: 1px solid var(--border-color, #3c3c3c);
  border-radius: 3px;
  font-family: var(--font-mono, 'JetBrains Mono', Consolas, monospace);
  font-size: 12px;
  white-space: pre-wrap;
  word-break: break-all;
  color: var(--text-primary, #d4d4d4);
}

.detail-no-message {
  color: var(--text-secondary, #9a9a9a);
}

.detail-location {
  margin-top: 6px;
  font-size: 11px;
  font-family: var(--font-mono, monospace);
  color: var(--accent-blue, #569cd6);
}

/* ── 原始输出 ── */
.raw-section {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--border-color, #3c3c3c);
  max-height: 40%;
}

.raw-header {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  cursor: pointer;
  user-select: none;
  background: var(--bg-dark, #2b2d30);
  flex-shrink: 0;
}

.raw-header:hover {
  background: var(--bg-hover, #383a3d);
}

.raw-title {
  font-size: 11px;
  font-weight: 600;
}

.raw-count {
  margin-left: auto;
  font-size: 11px;
  color: var(--text-secondary, #9a9a9a);
}

.raw-content {
  overflow-y: auto;
  padding: 2px 0;
  min-height: 60px;
  max-height: 160px;
  font-family: var(--font-mono, 'JetBrains Mono', Consolas, monospace);
  font-size: 12px;
}

.raw-line {
  padding: 0 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
}

.raw-stdout {
  color: var(--text-primary, #d4d4d4);
}

.raw-stderr {
  color: var(--accent-red, #f44747);
}

.raw-empty {
  padding: 6px 12px;
  color: var(--text-secondary, #9a9a9a);
}
</style>
