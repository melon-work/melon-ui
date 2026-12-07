<script setup lang="ts">
// ── 上下文存档查看/对比（方案 C' 内部计划，八轮 UI 定案）──
// 数据=session/getProjection（agent 转发的终值投影存档，写入什么读出什么）；
// 查看模式=严格接口结构两级树（一级 system/#N role，二级 content 块；组头彩色
// 标识层含元数据，内容区纯文本）；对比模式=规范序列化（接口格式、无元数据）+
// ContextDiffPane（Monaco 全托管：对齐/折叠/高亮/同步滚动）。
import { computed, onMounted, ref } from 'vue'
import { emitViewAction } from '@/composables/useEventBus'
import { waterApi } from '@/api/water'
import ContextDiffPane from './components/ContextDiffPane.vue'
import { blockLabel, blockText, firstLine, serializeProjection, type Projection } from './components/contextProjection'

const props = defineProps<{
  params?: { sessionId?: string; turnId?: string; buildId?: string; compare?: boolean }
}>()

const sessionId = computed(() => props.params?.sessionId ?? '')
const turnId = computed(() => props.params?.turnId ?? '')

// ── 模式：view（单次存档结构树）| compare（两次存档 Monaco diff）──
const mode = ref<'view' | 'compare'>(props.params?.compare || !props.params?.buildId ? 'compare' : 'view')
const loading = ref(false)
const err = ref('')

// ── 查看模式 ──
const proj = ref<Projection | null>(null)
const nav = ref<string>('all') // all | sys | m{i}
const collapsed = ref(new Set<string>())
const isOpen = (k: string) => !collapsed.value.has(k)
function toggle(k: string) {
  const s = new Set(collapsed.value)
  s.has(k) ? s.delete(k) : s.add(k)
  collapsed.value = s
}
const fmtBytes = (n?: number) => (n == null ? '—' : n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : String(n))

/** 分页循环拉全量投影（每页默认 2MB 截面，nextIdx 续拉） */
async function fetchProjection(buildId: string): Promise<Projection> {
  const messages: Projection['messages'] = []
  let from = 0
  let system = ''
  let tid = ''
  for (let guard = 0; guard < 200; guard++) {
    const r = await waterApi.sessionGetProjection({ sessionId: sessionId.value, buildId, fromIdx: from, limit: 500 })
    system = r.system
    tid = r.turnId
    messages.push(...r.messages)
    if (r.pagination.nextIdx == null) break
    from = r.pagination.nextIdx
  }
  return { buildId, turnId: tid, system, messages }
}

async function loadView(buildId: string) {
  loading.value = true
  err.value = ''
  proj.value = null
  try {
    proj.value = await fetchProjection(buildId)
  } catch (e: any) {
    err.value = e?.message ?? '读取投影存档失败'
  } finally {
    loading.value = false
  }
}

// ── 对比模式 ──
interface BuildRow { buildId: string; label: string }
const builds = ref<BuildRow[]>([])
const selA = ref('')
const selB = ref('')
const diffOnly = ref(true)
const textA = ref('')
const textB = ref('')
const cmpLoading = ref(false)
const cmpErr = ref('')

async function loadBuildList() {
  const r: any = await waterApi.sessionGetEntries({
    sessionId: sessionId.value, rail: 'trace', kinds: ['build', 'usage'],
  })
  // 编号与 usage 卡同口径：ts 序把 build 配对到其后第一条 usage（调用#k）；
  // 无 usage 配对的 build=瞬态重试的失败尝试（build 落了档、调用未完成），
  // 标「尝试」——避免选择器 #n 与 usage 卡 #n 指向不同 build 的错位
  const rows = ((r?.entries ?? []) as any[]).filter(ev => ev?.turnId === turnId.value)
  const labelOf = (ev: any, name: string) =>
    `${name} · wb-${String(ev.buildId ?? '').replace(/^wb-/, '').slice(0, 6)} · ` +
    `${((ev.tokensAfter ?? ev.tokensBefore ?? 0) as number).toLocaleString()} tok${ev.compacted ? ' · 已压缩' : ''}`
  const out: BuildRow[] = []
  let pending: any = null
  let usageIdx = 0
  for (const ev of rows) {
    if (ev.op === 'build' && ev.buildId) {
      if (pending) out.push({ buildId: pending.buildId, label: labelOf(pending, `尝试（无调用记录）`) })
      pending = ev
    } else if (ev.op === 'usage') {
      usageIdx++
      if (pending) {
        out.push({ buildId: pending.buildId, label: labelOf(pending, `调用#${usageIdx}`) })
        pending = null
      }
    }
  }
  if (pending) out.push({ buildId: pending.buildId, label: labelOf(pending, '尝试（无调用记录）') })
  builds.value = out
  // 默认取最后两次（最近演进）；从查看模式切来时 toCompare 会以预置 A 覆盖
  const n = builds.value.length
  if (n >= 1) selA.value = builds.value[n - 1].buildId
  if (n >= 2) selB.value = builds.value[n - 2].buildId
}

async function loadCompare() {
  if (!selA.value || !selB.value || selA.value === selB.value) return
  cmpLoading.value = true
  cmpErr.value = ''
  try {
    const [a, b] = await Promise.all([fetchProjection(selA.value), fetchProjection(selB.value)])
    textA.value = serializeProjection(a)
    textB.value = serializeProjection(b)
  } catch (e: any) {
    cmpErr.value = e?.message ?? '读取投影存档失败'
  } finally {
    cmpLoading.value = false
  }
}

// ── 模式切换（查看→对比预置 A=当前 buildId；清单加载后再校正默认 B）──
function toCompare() {
  mode.value = 'compare'
  const preset = props.params?.buildId
  if (builds.value.length) {
    if (preset && builds.value.some(b => b.buildId === preset)) selA.value = preset
    if (selA.value === selB.value) {
      selB.value = builds.value.find(b => b.buildId !== selA.value)?.buildId ?? ''
    }
    loadCompare()
    return
  }
  cmpLoading.value = true
  loadBuildList().then(() => {
    // loadBuildList 的默认赋值（末两条）之后：预置 A 优先，B 避开与 A 相同
    if (preset && builds.value.some(b => b.buildId === preset)) selA.value = preset
    if (!selB.value || selB.value === selA.value) {
      selB.value = builds.value.find(b => b.buildId !== selA.value)?.buildId ?? ''
    }
    cmpLoading.value = false
    loadCompare()
  }).catch((e: any) => { cmpLoading.value = false; cmpErr.value = e?.message ?? '读取 build 清单失败' })
}
// 注：单次查看→对比单向切换即够；对比侧选单次查看暂未提供入口（后续可加）

onMounted(() => {
  if (!sessionId.value) {
    err.value = '缺少 sessionId'
    return
  }
  if (mode.value === 'view' && props.params?.buildId) {
    loadView(props.params.buildId)
  } else {
    loading.value = true
    loadBuildList().then(() => { loading.value = false; loadCompare() })
      .catch((e: any) => { loading.value = false; cmpErr.value = e?.message ?? '读取 build 清单失败' })
  }
})

function close() {
  emitViewAction({ viewId: 'water-context-replay', action: 'close' })
}
</script>

<template>
  <div class="ctx-replay">
    <!-- 标题栏（对比模式：A/B 选择器+仅差异开关并入一行） -->
    <div class="cr-head">
      <span class="cr-title">上下文存档<template v-if="turnId"> · turn {{ turnId.slice(0, 8) }}</template></span>
      <template v-if="mode === 'view'">
        <span class="cr-build">{{ proj?.buildId }}</span>
        <button class="cr-btn" :disabled="!proj" @click="toCompare">对比</button>
      </template>
      <template v-else>
        <select v-model="selA" class="cr-sel" @change="loadCompare">
          <option v-for="b in builds" :key="b.buildId" :value="b.buildId">{{ b.label }}</option>
        </select>
        <span class="cr-arrow">→</span>
        <select v-model="selB" class="cr-sel" @change="loadCompare">
          <option v-for="b in builds" :key="b.buildId" :value="b.buildId">{{ b.label }}</option>
        </select>
        <label class="cr-chk" title="开=未更改区域折叠（逐段可展开）；关=逐行全显，差异行仍高亮">
          <input v-model="diffOnly" type="checkbox">仅显示差异
        </label>
      </template>
      <span class="cr-space" />
      <span v-if="proj" class="cr-meta">{{ fmtBytes((proj.system.length || 0) + proj.messages.reduce((s, m) => s + JSON.stringify(m).length, 0)) }}</span>
      <button class="cr-close" aria-label="关闭" @click="close">✕</button>
    </div>

    <!-- 查看模式：左大纲 + 右结构树（严格接口结构两级，默认展开可折叠） -->
    <div v-if="mode === 'view'" class="cr-body">
      <div class="cr-outline">
        <div class="o-label">视图</div>
        <div class="o-item" :class="{ sel: nav === 'all' }" @click="nav = 'all'">全部（结构树）</div>
        <div class="o-label">接口结构</div>
        <div class="o-item" :class="{ sel: nav === 'sys' }" @click="nav = 'sys'"><span class="o-role r-sys">sys</span>system</div>
        <div v-for="(m, i) in proj?.messages ?? []" :key="i" class="o-item" :class="{ sel: nav === 'm' + i }" @click="nav = 'm' + i">
          <span class="o-role" :class="m.role === 'user' ? 'r-user' : 'r-asst'">{{ m.role === 'user' ? 'user' : 'asst' }}</span>
          <span class="o-id">{{ firstLine(blockText(m.content[0] ?? { type: 'text' })) }}</span>
        </div>
      </div>
      <div class="cr-reader">
        <div v-if="loading" class="cr-state">读取中…</div>
        <div v-else-if="err" class="cr-state cr-err">{{ err }}<div class="cr-hint">存档机制上线前的历史调用无存档（新调用起逐次落档）</div></div>
        <template v-else-if="proj">
          <!-- 全部：system 组 + 逐条消息组（组头=彩色标识层，内容区纯文本） -->
          <template v-if="nav === 'all'">
            <div class="grp" :class="{ closed: !isOpen('g:sys') }">
              <button class="g-head g-sys" @click="toggle('g:sys')"><span class="chev" :class="{ open: isOpen('g:sys') }">▸</span>system<span class="g-meta">{{ proj.system.length }} 字符</span></button>
              <div class="g-body"><pre>{{ proj.system }}</pre></div>
            </div>
            <div v-for="(m, i) in proj.messages" :key="i" class="grp" :class="{ closed: !isOpen('g:m' + i) }">
              <button class="g-head" :class="m.role === 'user' ? 'g-user' : 'g-asst'" @click="toggle('g:m' + i)">
                <span class="chev" :class="{ open: isOpen('g:m' + i) }">▸</span>#{{ i }} {{ m.role }}
                <span class="g-sub">{{ firstLine(blockText(m.content[0] ?? { type: 'text' })) }}</span>
                <span class="g-meta">{{ m.content.length }} 块</span>
              </button>
              <div class="g-body">
                <div v-for="(b, j) in m.content" :key="j" class="blk" :class="{ closed: !isOpen(`b:${i}:${j}`) }">
                  <button class="b-head" @click="toggle(`b:${i}:${j}`)"><span class="chev" :class="{ open: isOpen(`b:${i}:${j}`) }">▸</span><span class="b-type" :class="b.type === 'toolUse' ? 't-use' : b.type === 'toolResult' ? 't-res' : 't-txt'">{{ b.type }}</span><span class="b-label">{{ blockLabel(b) }}</span></button>
                  <div class="b-body"><pre>{{ blockText(b) }}</pre></div>
                </div>
              </div>
            </div>
          </template>
          <!-- 单条目视图 -->
          <template v-else-if="nav === 'sys'">
            <pre class="cr-single">{{ proj.system }}</pre>
          </template>
          <template v-else>
            <pre class="cr-single">{{ (proj.messages[Number(nav.slice(1))]?.content ?? []).map(blockText).join('\n\n') }}</pre>
          </template>
        </template>
      </div>
    </div>

    <!-- 对比模式：Monaco diff 全托管 -->
    <div v-else class="cr-cmp">
      <div v-if="cmpLoading" class="cr-state">读取两次投影存档中…</div>
      <div v-else-if="cmpErr" class="cr-state cr-err">{{ cmpErr }}</div>
      <div v-else-if="!builds.length" class="cr-state">本轮无 build 存档记录（存档机制上线前的历史调用）</div>
      <div v-else-if="!selA || !selB || selA === selB" class="cr-state">请选择两个不同的调用</div>
      <ContextDiffPane v-else :original="textA" :modified="textB" :diff-only="diffOnly" />
    </div>
  </div>
</template>

<style scoped>
.ctx-replay { display: flex; flex-direction: column; height: 100%; background: var(--bg-darkest, #1e1f22); color: var(--text, #bbb); font-size: 13px; }
.cr-head { display: flex; align-items: center; gap: 10px; padding: 8px 14px; border-bottom: 1px solid var(--border-soft, #3a3d3f); background: var(--bg-medium, #313438); flex: none; }
.cr-title { color: var(--text-bright, #d9d9d9); }
.cr-build { font-family: monospace; font-size: 11.5px; color: var(--text-sec, #808080); }
.cr-btn { font-size: 12px; color: var(--accent-blue, #3592c4); border: 1px solid var(--border-soft, #3a3d3f); border-radius: 4px; padding: 1px 10px; cursor: pointer; background: none; }
.cr-btn:hover:not(:disabled) { background: rgba(53, 146, 196, .12); }
.cr-btn:disabled { opacity: .5; cursor: default; }
.cr-sel { font-size: 12px; }
.cr-arrow { color: var(--text-sec, #808080); }
.cr-chk { font-size: 11.5px; cursor: pointer; }
.cr-space { flex: 1; }
.cr-meta { font-family: monospace; font-size: 11px; color: var(--text-sec, #808080); }
.cr-close { color: var(--text-sec, #808080); font-size: 15px; padding: 2px 8px; border-radius: 4px; }
.cr-close:hover { background: var(--bg-light, #393b40); color: var(--text-bright, #d9d9d9); }
.cr-body { flex: 1; display: flex; min-height: 0; }
.cr-outline { width: 260px; flex: none; border-right: 1px solid var(--border-soft, #3a3d3f); overflow-y: auto; padding: 6px 0; }
.o-label { font-size: 11px; color: var(--text-sec, #808080); padding: 6px 14px 2px; }
.o-item { padding: 3px 14px; cursor: pointer; font-size: 12px; display: flex; gap: 8px; align-items: center; }
.o-item:hover { background: var(--bg-medium, #313438); }
.o-item.sel { background: rgba(53, 146, 196, .12); box-shadow: inset 2px 0 0 var(--accent-blue, #3592c4); }
.o-id { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11.5px; }
.o-role { font-size: 10px; border-radius: 3px; padding: 0 5px; flex: none; }
.r-sys { color: #59a869; border: 1px solid #59a869; }
.r-user { color: #c97a2e; border: 1px solid #c97a2e; }
.r-asst { color: #b180d7; border: 1px solid #b180d7; }
.cr-reader { flex: 1; overflow-y: auto; padding: 10px 14px; min-width: 0; }
.cr-single { font-family: monospace; font-size: 12px; line-height: 1.6; white-space: pre-wrap; word-break: break-word; color: var(--text-bright, #d9d9d9); }
.cr-state { padding: 40px 20px; text-align: center; color: var(--text-sec, #808080); flex: 1; }
.cr-err { color: #c75450; }
.cr-hint { font-size: 11.5px; margin-top: 6px; color: var(--text-sec, #808080); }
.cr-cmp { flex: 1; display: flex; min-height: 0; }
/* 结构树（组头=彩色标识层；内容区纯文本） */
.grp { margin-bottom: 6px; }
.g-head { display: flex; align-items: center; gap: 8px; width: 100%; padding: 4px 10px; border: none; border-radius: 6px; cursor: pointer; font: inherit; font-size: 12px; text-align: left; }
.g-head:hover { filter: brightness(1.15); }
.g-sys { background: rgba(89, 168, 105, .13); border-left: 3px solid #59a869; color: #59a869; }
.g-user { background: rgba(201, 122, 46, .12); border-left: 3px solid #c97a2e; color: #c97a2e; }
.g-asst { background: rgba(177, 128, 215, .12); border-left: 3px solid #b180d7; color: #b180d7; }
.g-sub { color: var(--text-sec, #808080); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.g-meta { margin-left: auto; flex: none; font-family: monospace; font-size: 10.5px; color: var(--text-sec, #808080); }
.g-body { padding: 2px 8px 4px 18px; }
.grp.closed > .g-body { display: none; }
.g-body pre, .b-body pre { font-family: monospace; font-size: 11.5px; line-height: 1.55; color: var(--text-bright, #d9d9d9); white-space: pre-wrap; word-break: break-word; margin: 0; }
.blk { margin: 2px 0; }
.b-head { display: flex; align-items: center; gap: 8px; width: 100%; padding: 2px 8px; border: none; border-radius: 5px; cursor: pointer; font: inherit; font-size: 11px; text-align: left; background: var(--bg-medium, #313438); }
.b-type { font-family: monospace; }
.t-use { color: #b180d7; } .t-res { color: #3592c4; } .t-txt { color: var(--text-sec, #808080); }
.b-label { color: var(--text-sec, #808080); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.b-body { padding: 1px 8px 3px 14px; }
.blk.closed > .b-body { display: none; }
.chev { color: var(--text-sec, #808080); font-size: 11px; transition: transform .15s; display: inline-block; transform: rotate(0); }
.chev.open { transform: rotate(90deg); }
</style>
