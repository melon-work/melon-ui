<template>
  <div class="markdown-preview">
    <div class="markdown-body-wrapper">
      <div class="markdown-main">
        <div
          v-show="cur.mode === 'preview'"
          ref="contentContainer"
          class="markdown-content"
          @scroll="onContentScroll"
        >
          <div v-if="cur.error" class="preview-error">{{ cur.error }}</div>
          <div
            v-else
            ref="previewBody"
            class="markdown-body"
            v-html="sanitizedHtml"
          />
        </div>

        <div v-show="cur.mode === 'edit'" class="markdown-editor">
          <MonacoEditor
            v-if="cur.mode === 'edit' && cur.filePath"
            :key="cur.tabId"
            ref="monacoEditorRef"
            v-model="cur.draft"
            language="markdown"
            :word-wrap="wordWrap"
            :options="editorExtraOptions"
            :on-save="saveCurrent"
            @ready="onEditorReady"
          />
          <div v-else class="preview-error">未指定文件路径</div>
        </div>

        <!-- 悬浮工具栏：贴内容区右上角，不单独占一行；目录面板在 .markdown-main 之外，互不遮挡 -->
        <div class="markdown-toolbar">
          <div class="markdown-mode-toggle">
            <button
              :class="{ active: cur.mode === 'preview' }"
              title="预览"
              @click="setMode('preview')"
            >
              预览
            </button>
            <button
              :class="{ active: cur.mode === 'edit' }"
              title="编辑"
              @click="setMode('edit')"
            >
              编辑
            </button>
          </div>
          <button
            v-if="cur.mode === 'edit'"
            class="action-btn wrap-toggle"
            :class="{ active: wordWrapOn }"
            :title="wordWrapOn ? '自动换行：开（点击关闭）' : '自动换行：关（点击开启）'"
            :aria-pressed="wordWrapOn"
            @click="toggleWordWrap"
          >
            自动换行
          </button>
          <button
            class="action-btn outline-toggle"
            :class="{ active: outlineVisible }"
            :title="outlineVisible ? '隐藏目录' : '显示目录'"
            @click="outlineVisible = !outlineVisible"
          >
            {{ outlineVisible ? '隐藏目录' : '显示目录' }}
          </button>
        </div>
      </div>

      <div v-if="showOutline" class="outline-resizer" @mousedown="onResizerMouseDown" />
      <div
        v-if="showOutline"
        class="markdown-outline"
        :style="{ width: outlineWidth + 'px' }"
      >
        <div class="outline-title">目录</div>
        <div v-if="outline.length === 0" class="outline-empty">
          <div class="outline-empty-title">暂无目录</div>
          <div class="outline-empty-hint">添加 # 到 ###### 标题后将在这里显示</div>
        </div>
        <div
          v-for="item in outline"
          :key="item.id"
          class="outline-item"
          :class="[
            `level-${item.level}`,
            { active: activeHeadingId === item.id },
          ]"
          @click="scrollToHeading(item.id)"
        >
          {{ item.text }}
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import type * as monaco from 'monaco-editor'
import DOMPurify from 'dompurify'
import { fsApi } from '@/api/fs'
import MonacoEditor from '@/components/editor/MonacoEditor.vue'
import { onPanelAction } from '@/composables/useEventBus'
import { modelManager } from '@/composables/useModelManager'
import { pushNotification } from '@/composables/useNotifications'
import { useEditorConfig } from '@/composables/useEditorConfig'
import { renderMarkdown } from './mdRender'
import { mapThroughAnchors } from './mdPosition'
import {
  createMarkdownTabState,
  ensureTabState,
  type MarkdownMode,
  type MarkdownTabData,
  type MarkdownTabState,
} from './markdownTabs'

/** md 标签页数据：modelManager 的 ViewData + 内容搜索跳入携带的 lineNumber */
type MarkdownPreviewData = MarkdownTabData & {
  // 内容搜索跳入时传入；非空则进入 edit 模式并跳到该行
  lineNumber?: number
}

const props = defineProps<{
  data?: MarkdownPreviewData | null
}>()

const VIEW_ID = 'markdown-preview'

// 未指定文件路径时的只读占位状态
const NO_FILE = createMarkdownTabState('', '')
NO_FILE.error = '未指定文件路径'

/**
 * 当前标签页的状态。所有 md 标签页共用本组件这一个实例（MainView 每个 viewId 只渲染一份）：
 * 模式/草稿/滚动位置按标签页存在各自的数据对象上（见 markdownTabs），实例自己只记「现在显示谁」。
 * 实例被重建时按当前 data 重新指回去，未保存的草稿不丢。
 */
const current = shallowRef<MarkdownTabState | null>(null)
const cur = computed<MarkdownTabState>(() => current.value ?? NO_FILE)

const activeHeadingId = ref<string>('')
const contentContainer = ref<HTMLDivElement | null>(null)
const previewBody = ref<HTMLDivElement | null>(null)
const monacoEditorRef = ref<InstanceType<typeof MonacoEditor> | null>(null)
const outlineVisible = ref(true)
const outlineWidth = ref(200)
// 目录定位：点击目录项把标题滚到距视口顶这段距离处；滚动时的「当前标题」判定用同一口径
//（多留 1px 容差），否则点完目录项高亮仍停在上一项
const HEADING_TOP_OFFSET = 12

/**
 * Monaco 实例在组件挂载后的下一个 tick 才创建：ref 非空不代表能调用定位/还原
 * （实例未创建时调用是空操作，会把待办项白白消耗掉）。以 ready 事件为准，
 * 记录「哪个标签页的编辑器已就绪」；编辑器实例一变（切标签页 / 重建）即失效。
 */
const editorReadyTabId = ref<string | null>(null)
watch(monacoEditorRef, () => {
  editorReadyTabId.value = null
})

// 一次词法分析同时产出分块 HTML（每个顶层块带 data-line=起始行）与标题大纲，
// 二者同源：大纲里的 id/行号与渲染结果必然对得上
const rendered = computed(() => renderMarkdown(cur.value.draft))
const outline = computed(() => rendered.value.headings)
const sanitizedHtml = computed(() =>
  DOMPurify.sanitize(rendered.value.html, { ADD_ATTR: ['id'] }),
)
const showOutline = computed(() => outlineVisible.value)
const lineCount = computed(() => cur.value.draft.split('\n').length)

// ── 自动换行 ──
// 缺省跟随设置页的 editor.wordWrap；工具栏上手动切换后以本地覆盖为准（跨会话记住）。
// 换行是阅读/编辑偏好而非文档状态，所有 md 标签页共用。
type WordWrap = 'off' | 'on' | 'wordWrapColumn' | 'bounded'

const WORD_WRAP_KEY = 'melon.markdown.wordWrap'

function readWrapOverride(): WordWrap | null {
  const v = localStorage.getItem(WORD_WRAP_KEY)
  return v === 'on' || v === 'off' ? v : null
}

const wrapOverride = ref<WordWrap | null>(readWrapOverride())
const { editorConfig } = useEditorConfig()
const wordWrap = computed<WordWrap>(
  () => wrapOverride.value ?? editorConfig.value.wordWrap ?? 'off',
)
const wordWrapOn = computed(() => wordWrap.value !== 'off')

function toggleWordWrap() {
  wrapOverride.value = wordWrapOn.value ? 'off' : 'on'
  localStorage.setItem(WORD_WRAP_KEY, wrapOverride.value)
}

// 编辑器顶部留白给悬浮工具栏，首行文字不被遮挡
const editorExtraOptions: monaco.editor.IStandaloneEditorConstructionOptions = {
  padding: { top: 40 },
}

// ── 标签页切换 / 内容读取 ──

/** 离开当前标签页、切出编辑模式、编辑器即将重建之前调用：把正在显示的滚动位置/光标写回状态 */
function captureLiveState(st: MarkdownTabState) {
  if (st.mode === 'edit') {
    const ed = monacoEditorRef.value
    if (!ed) return
    // 实例未就绪时取不到——取不到就保留旧值
    const viewState = ed.getViewState()
    if (viewState) st.editViewState = viewState
    const topLine = ed.getTopLine()
    if (topLine != null) st.editTopLine = topLine
  } else {
    // 视图整体隐藏时（当前是非 md 标签页）容器没有布局，scrollTop 读到的是 0：
    // 写回去会把该标签页记好的位置冲掉。没有布局就不抓，位置由 scroll 事件的实时记录兜着
    const container = contentContainer.value
    if (container && container.clientHeight > 0) st.previewScrollTop = container.scrollTop
  }
}

/**
 * 标签页数据变化（flush:sync——props 更新的同一次渲染里就要切到新标签页的状态，
 * 且此刻 DOM/编辑器实例还是旧标签页的，正好用来回写旧位置）。
 */
function onTabDataChange(data: MarkdownPreviewData | null | undefined) {
  const prev = cur.value
  if (data?.tabId && prev !== NO_FILE && ensureTabState(data) === prev) {
    // 同一标签页的数据对象被替换（重新 open、回填 documentId、重命名）——状态随 { ...data } 带了过来
    if (data.filePath && data.filePath !== prev.filePath) {
      // 重命名：tabId 随路径变化。内容/草稿/模式/位置原样保留；编辑器会因 :key 变化重建，先把视图状态存回
      captureLiveState(prev)
      prev.filePath = data.filePath
      void loadTab(prev)
      nextTick(() => restorePosition(prev))
    }
    prev.tabId = data.tabId
    requestJump(prev, data.lineNumber, true)
    return
  }

  // 切换标签页
  if (prev !== NO_FILE) captureLiveState(prev)
  if (!data?.tabId || !data.filePath) {
    current.value = null
    return
  }
  const st = ensureTabState(data)
  current.value = st
  if (st.filePath !== data.filePath) {
    // 不在场时被重命名：同步路径与 tabId，内容照旧
    st.filePath = data.filePath
  }
  st.tabId = data.tabId
  void loadTab(st)
  requestJump(st, data.lineNumber, false)
  // DOM 更新后还原该标签页的浏览位置
  nextTick(() => restorePosition(st))
}

watch(() => props.data, onTabDataChange, { flush: 'sync', immediate: true })

/**
 * 读取文件内容。首次必读；之后只在无未保存修改时刷新——跟随磁盘上的外部修改，
 * 绝不覆盖草稿。只采纳最新一次读取的结果（快速来回切换时防乱序回包）。
 */
async function loadTab(st: MarkdownTabState) {
  if (st.loaded && st.draft !== st.saved) return
  const seq = ++st.readSeq
  // 首载时页面上还没有这个标签页的视图，不抓位置（滚动容器里是上一个标签页留下的值）
  const hadContent = st.loaded
  try {
    const result = await fsApi.readFile(st.filePath)
    if (st.readSeq !== seq) return
    st.error = ''
    if (st.draft === st.saved) {
      const changed = result.content !== st.draft
      // 编辑模式下内容被替换会重置 Monaco 光标：先存下视图状态，替换后还原
      if (changed && hadContent && cur.value === st) captureLiveState(st)
      st.saved = result.content
      st.draft = result.content
      if (changed) nextTick(() => restorePosition(st))
    }
    if (!st.loaded) {
      st.loaded = true
      // 首载完成：内容就绪后才执行等着的搜索跳行
      applyJump(st)
    }
  } catch (err: any) {
    if (st.readSeq !== seq) return
    st.error = err?.message || '文件加载失败'
    if (!st.loaded) {
      st.draft = ''
      st.saved = ''
    }
  }
}

/** 内容搜索跳入：记下请求行号并尝试执行 */
function requestJump(st: MarkdownTabState, line: number | undefined, live: boolean) {
  if (typeof line !== 'number') return
  st.requestedLine = line
  applyJump(st, live)
}

/**
 * 请求行号出现尚未消费的新值 → 切到编辑模式并定位到该行（同一行号再次激活不重复跳）。
 * 须内容已就绪。live：已挂载的编辑器属于本标签页，可立即执行；否则等它 ready。
 */
function applyJump(st: MarkdownTabState, live: boolean = false) {
  const line = st.requestedLine
  if (line == null || !st.loaded || line === st.consumedLineNumber) return
  st.consumedLineNumber = line
  st.mode = 'edit'
  st.pendingReveal = { line, align: 'center' }
  if (live) consumePendingReveal(st)
}

// ── 位置同步：预览视口 ↔ 编辑器视口 ──

/** 预览区顶层渲染块（带 data-line 的直接子元素），按文档顺序 */
function blockElements(): HTMLElement[] {
  const body = previewBody.value
  if (!body) return []
  return Array.from(body.children).filter(
    (el): el is HTMLElement => el.hasAttribute('data-line'),
  )
}

/** 块在滚动容器内容坐标系里的纵向偏移（与 scrollTop 同口径） */
function blockOffsets(blocks: HTMLElement[], container: HTMLElement): number[] {
  const base = container.getBoundingClientRect().top - container.scrollTop + container.clientTop
  return blocks.map((el) => el.getBoundingClientRect().top - base)
}

/**
 * 两个方向的锚点序列：块的起始源码行 ↔ 块的纵向像素偏移。
 * 末尾补一个「文档末尾」哨兵锚点，最后一个块内部也能按比例插值。
 */
function sourceLineAnchors(blocks: HTMLElement[], container: HTMLElement) {
  return {
    lines: [...blocks.map((el) => Number(el.getAttribute('data-line')) || 1), lineCount.value + 1],
    offsets: [...blockOffsets(blocks, container), container.scrollHeight],
  }
}

/** 预览视口顶部对应的（分数）源码行；预览无内容时为 null */
function topSourceLine(): number | null {
  const container = contentContainer.value
  const blocks = blockElements()
  if (!container || blocks.length === 0) return null
  const { lines, offsets } = sourceLineAnchors(blocks, container)
  return mapThroughAnchors(offsets, lines, container.scrollTop)
}

function scrollToSourceLine(st: MarkdownTabState, line: number) {
  if (cur.value !== st || st.mode !== 'preview') return
  const container = contentContainer.value
  if (!container) return
  const blocks = blockElements()
  if (blocks.length === 0) {
    container.scrollTop = 0
    return
  }
  const { lines, offsets } = sourceLineAnchors(blocks, container)
  container.scrollTop = mapThroughAnchors(lines, offsets, line)
}

/** 执行并清掉待定位项。只对已就绪的编辑器执行，否则留待 onEditorReady */
function consumePendingReveal(st: MarkdownTabState) {
  if (editorReadyTabId.value !== st.tabId) return
  const ed = monacoEditorRef.value
  const pending = st.pendingReveal
  if (!ed || !pending) return
  st.pendingReveal = null
  if (pending.align === 'center') {
    ed.revealLine(pending.line)
    return
  }
  // 预览→编辑：先还原光标/选区，再把目标行滚到顶部（光标若因此跑出屏幕，由编辑器落到目标行）
  if (st.editViewState) ed.restoreViewState(st.editViewState)
  ed.revealLineAtTop(Math.round(pending.line))
}

/** 编辑器里的位置：有待定位项先执行，否则还原该标签页上次的视图状态 */
function restoreEditPosition(st: MarkdownTabState) {
  if (st.pendingReveal) {
    consumePendingReveal(st)
  } else if (st.editViewState) {
    monacoEditorRef.value?.restoreViewState(st.editViewState)
  }
}

/** DOM 更新后还原标签页的浏览位置（预览滚动位置 / 编辑器视图状态） */
function restorePosition(st: MarkdownTabState) {
  if (cur.value !== st) return
  if (st.mode === 'preview') {
    const container = contentContainer.value
    if (container) container.scrollTop = st.previewScrollTop
  } else if (editorReadyTabId.value === st.tabId) {
    restoreEditPosition(st)
  }
}

// Monaco 在挂载后的下一个 tick 才创建实例：就绪后再还原视图状态 / 消费待定位项。
// 编辑器以 :key="cur.tabId" 渲染，就绪的必然是当前标签页的实例
function onEditorReady() {
  const st = cur.value
  editorReadyTabId.value = st.tabId
  restoreEditPosition(st)
}

function setMode(mode: MarkdownMode) {
  const st = cur.value
  if (st === NO_FILE || st.mode === mode) return
  if (mode === 'preview') {
    // 编辑→预览：记下视口顶部的源码行，预览可见后滚到对应位置
    captureLiveState(st)
    st.mode = 'preview'
    const line = st.editTopLine ?? 1
    nextTick(() => scrollToSourceLine(st, line))
  } else {
    // 预览→编辑：把预览视口顶部换算成源码行，编辑器就绪后滚过去
    captureLiveState(st)
    st.pendingReveal = { line: topSourceLine() ?? 1, align: 'top' }
    st.mode = 'edit'
  }
}

// ── 目录 ──

function escapeSelector(id: string): string {
  if (typeof CSS !== 'undefined' && CSS.escape) {
    return CSS.escape(id)
  }
  return id.replace(/([!"#$%&'()*+,.\/:;<=>?@[\\\]^`{|}~])/g, '\\$1')
}

function scrollToHeading(id: string) {
  activeHeadingId.value = id

  const st = cur.value
  const item = outline.value.find((h) => h.id === id)
  if (!item) return

  if (st.mode === 'edit') {
    st.pendingReveal = { line: item.line, align: 'center' }
    consumePendingReveal(st)
    return
  }

  nextTick(() => {
    const container = contentContainer.value
    const body = previewBody.value
    if (!container || !body) return
    const el = body.querySelector(`#${escapeSelector(id)}`) as HTMLElement | null
    if (!el) return
    const top = Math.max(0, el.offsetTop - HEADING_TOP_OFFSET)
    if (typeof container.scrollTo === 'function') {
      try {
        container.scrollTo({ top, behavior: 'smooth' })
      } catch {
        container.scrollTop = top
      }
    } else {
      container.scrollTop = top
    }
  })
}

function onResizerMouseDown(e: MouseEvent) {
  e.preventDefault()
  const startX = e.clientX
  const startWidth = outlineWidth.value

  function onMouseMove(ev: MouseEvent) {
    const delta = startX - ev.clientX
    outlineWidth.value = Math.max(120, Math.min(400, startWidth + delta))
  }

  function onMouseUp() {
    window.removeEventListener('mousemove', onMouseMove)
    window.removeEventListener('mouseup', onMouseUp)
  }

  window.addEventListener('mousemove', onMouseMove)
  window.addEventListener('mouseup', onMouseUp)
}

function onContentScroll() {
  const st = cur.value
  const container = contentContainer.value
  // 隐藏态下触发的 scroll 读到的是 0，不记（同 captureLiveState）
  if (st !== NO_FILE && container && container.clientHeight > 0) {
    st.previewScrollTop = container.scrollTop
  }
  if (!previewBody.value || outline.value.length === 0) return
  const headings = Array.from(previewBody.value.querySelectorAll('h1, h2, h3, h4, h5, h6')) as HTMLElement[]
  const scrollContainer = previewBody.value.parentElement
  if (!scrollContainer) return
  const containerRect = scrollContainer.getBoundingClientRect()

  let currentId = ''
  for (const h of headings) {
    const rect = h.getBoundingClientRect()
    if (rect.top <= containerRect.top + HEADING_TOP_OFFSET + 1) {
      currentId = h.id
    } else {
      break
    }
  }
  if (currentId) {
    activeHeadingId.value = currentId
  }
}

// ── 保存 ──

/** 按 tabId 找标签页状态：关闭标签页的保存流程只带 tabId，状态挂在标签页数据对象上 */
function stateOfTab(tabId: string): MarkdownTabState | undefined {
  const data = modelManager.tabDataMap.value.get(tabId) as MarkdownTabData | undefined
  return data?.mdState
}

async function saveTab(tabId?: string) {
  // 指定了 tabId 就只存该标签页（找不到说明它已被移除，没有可存的东西）；未指定才作用于当前标签页
  const st = tabId ? stateOfTab(tabId) : cur.value
  if (!st || st === NO_FILE || !st.filePath) {
    console.error('[MarkdownPreview] 未指定文件路径')
    return
  }
  // 先同步取值：关闭标签页的"保存"流程不等待写盘完成，标签页随后可能已被移除
  const filePath = st.filePath
  const content = st.draft
  try {
    await fsApi.writeFile(filePath, content)
    st.saved = content
    // 首载失败过的标签页：内容此刻已确知并落盘，清掉错误条、不再触发重读
    st.error = ''
    st.loaded = true
    modelManager.setTabModified(st.tabId, st.draft !== content)
  } catch (err: any) {
    console.error('[MarkdownPreview] 保存失败:', err?.message || err)
    // 与其它保存路径一致，失败必须让用户看见：关闭标签页时选「保存」的流程不等待写盘结果，
    // 没有提示就成了静默丢失
    const fileName = filePath.split(/[\\/]/).pop() || filePath
    pushNotification('error', `保存「${fileName}」失败：${err?.message || err}`, {
      source: 'markdown-preview',
    })
  }
}

function saveCurrent() {
  void saveTab()
}

watch(
  () => [cur.value.tabId, cur.value.draft !== cur.value.saved],
  () => {
    const st = cur.value
    if (st !== NO_FILE && st.tabId) {
      modelManager.setTabModified(st.tabId, st.draft !== st.saved)
    }
  },
)

// ── 生命周期 ──

let unsubPanelAction: (() => void) | null = null

onMounted(() => {
  unsubPanelAction = onPanelAction((payload) => {
    if (payload.viewId !== VIEW_ID) return
    // panel-action 按 viewId 广播：带 tabId 时只作用于该标签页（关闭标签页的保存流程），否则作用于当前标签页
    const target = payload.tabId ? stateOfTab(payload.tabId) : cur.value
    if (!target || target === NO_FILE) return
    if (payload.actionId === 'preview' || payload.actionId === 'edit') {
      if (target === cur.value) {
        setMode(payload.actionId)
      } else {
        target.mode = payload.actionId
      }
    }
    if (payload.actionId === 'save') void saveTab(target.tabId)
  })
})

onUnmounted(() => {
  unsubPanelAction?.()
})
</script>

<style scoped>
.markdown-preview {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  background: var(--bg-darkest);
}

.markdown-body-wrapper {
  flex: 1;
  display: flex;
  min-height: 0;
  overflow: hidden;
}

/* 内容列（预览 / 编辑器）：悬浮工具栏的定位基准；目录面板在其右侧，互不遮挡 */
.markdown-main {
  position: relative;
  flex: 1;
  display: flex;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

/* 悬浮工具栏：贴内容区右上角（right 让开滚动条），不单独占一行 */
.markdown-toolbar {
  position: absolute;
  top: 8px;
  right: 18px;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 6px;
}

.action-btn {
  height: 22px;
  padding: 0 10px;
  font-size: 12px;
  line-height: 1;
  color: var(--text-secondary);
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  transition: background 0.15s, color 0.15s, border-color 0.15s;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
}

.action-btn:hover:not(:disabled) {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.action-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.action-btn.active {
  background: var(--accent-orange);
  color: var(--text-bright);
  border-color: var(--accent-orange);
}

.markdown-mode-toggle {
  display: inline-flex;
  align-items: center;
  gap: 0;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  overflow: hidden;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
}

.markdown-mode-toggle button {
  height: 22px;
  padding: 0 12px;
  font-size: 12px;
  line-height: 1;
  color: var(--text-secondary);
  background: transparent;
  border: none;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background 0.15s, color 0.15s;
}

.markdown-mode-toggle button:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.markdown-mode-toggle button.active {
  background: var(--accent-orange);
  color: var(--text-bright);
}

/* z-index:0 建立独立层叠上下文——Monaco 内部控件/滚动条的 z-index 再高也压不住悬浮工具栏 */
.markdown-content {
  position: relative;
  z-index: 0;
  flex: 1;
  min-width: 0;
  overflow: auto;
}

/* 深色滚动条，与 Left/Right/Bottom 面板保持一致 */
.markdown-content::-webkit-scrollbar,
.markdown-outline::-webkit-scrollbar { width: 8px; height: 8px; }
.markdown-content::-webkit-scrollbar-track,
.markdown-outline::-webkit-scrollbar-track { background: transparent; }
.markdown-content::-webkit-scrollbar-thumb,
.markdown-outline::-webkit-scrollbar-thumb {
  background: var(--bg-lighter);
  border-radius: 4px;
}
.markdown-content::-webkit-scrollbar-thumb:hover,
.markdown-outline::-webkit-scrollbar-thumb:hover { background: #5a5d5f; }

/* 阅读版心：layout.contentWidthMode=full 时根节点写 --content-max-width:none 放开（居中缺省回落 860px）。
   顶部留白 40px 让过悬浮工具栏（8px 偏移 + 22px 按钮高），首行文字不被遮挡 */
.markdown-body {
  max-width: var(--content-max-width, 860px);
  margin: 0 auto;
  padding: 40px 32px 24px;
  color: var(--text-primary);
  line-height: 1.6;
  font-size: 14px;
  /* 覆盖 App.vue .app 全局 user-select:none——预览正文是阅读型文本，须支持选择/复制 */
  user-select: text;
  -webkit-user-select: text;
}

.markdown-body :deep(h1),
.markdown-body :deep(h2),
.markdown-body :deep(h3),
.markdown-body :deep(h4),
.markdown-body :deep(h5),
.markdown-body :deep(h6) {
  color: var(--text-bright);
  font-weight: 600;
  margin-top: 24px;
  margin-bottom: 12px;
  line-height: 1.3;
  scroll-margin-top: 12px;
}

.markdown-body :deep(h1) { font-size: 24px; }
.markdown-body :deep(h2) { font-size: 20px; }
.markdown-body :deep(h3) { font-size: 18px; }
.markdown-body :deep(h4) { font-size: 16px; }
.markdown-body :deep(h5) { font-size: 14px; }
.markdown-body :deep(h6) { font-size: 13px; }

.markdown-body :deep(p) {
  margin: 0 0 12px 0;
}

.markdown-body :deep(a) {
  color: var(--accent-orange);
  text-decoration: none;
}

.markdown-body :deep(a:hover) {
  text-decoration: underline;
}

.markdown-body :deep(ul),
.markdown-body :deep(ol) {
  margin: 0 0 12px 0;
  padding-left: 24px;
}

.markdown-body :deep(li) {
  margin-bottom: 4px;
}

.markdown-body :deep(code) {
  font-family: 'JetBrains Mono', 'Fira Code', 'Consolas', monospace;
  background: var(--bg-dark);
  padding: 2px 6px;
  border-radius: 3px;
  font-size: 13px;
  color: var(--text-primary);
}

.markdown-body :deep(pre) {
  background: var(--bg-dark);
  padding: 12px 16px;
  border-radius: 4px;
  overflow-x: auto;
  margin: 0 0 12px 0;
}

/* 代码块横向滚动条深色化 */
.markdown-body :deep(pre::-webkit-scrollbar) { width: 8px; height: 8px; }
.markdown-body :deep(pre::-webkit-scrollbar-track) { background: transparent; }
.markdown-body :deep(pre::-webkit-scrollbar-thumb) {
  background: var(--bg-lighter);
  border-radius: 4px;
}
.markdown-body :deep(pre::-webkit-scrollbar-thumb:hover) { background: #5a5d5f; }

.markdown-body :deep(pre code) {
  background: transparent;
  padding: 0;
  border-radius: 0;
  font-size: 13px;
  line-height: 1.5;
}

.markdown-body :deep(blockquote) {
  margin: 0 0 12px 0;
  padding: 4px 12px;
  border-left: 3px solid var(--accent-orange);
  color: var(--text-secondary);
  background: var(--bg-dark);
  border-radius: 0 4px 4px 0;
}

.markdown-body :deep(hr) {
  border: none;
  border-top: 1px solid var(--border-color);
  margin: 16px 0;
}

.markdown-body :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: 0 0 12px 0;
  font-size: 13px;
}

.markdown-body :deep(th),
.markdown-body :deep(td) {
  padding: 6px 10px;
  border: 1px solid var(--border-color);
  text-align: left;
}

.markdown-body :deep(th) {
  background: var(--bg-dark);
  color: var(--text-bright);
  font-weight: 600;
}

.markdown-body :deep(tr:nth-child(even)) {
  background: var(--bg-dark);
}

.markdown-body :deep(img) {
  max-width: 100%;
  height: auto;
  display: block;
  margin: 12px 0;
}

.markdown-editor {
  position: relative;
  z-index: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
}

.markdown-outline {
  width: 200px;
  flex-shrink: 0;
  border-left: 1px solid var(--border-color);
  background: var(--bg-dark);
  overflow-y: auto;
  padding: 12px 0;
}

.outline-resizer {
  width: 4px;
  flex-shrink: 0;
  cursor: col-resize;
  background: transparent;
  transition: background 0.15s;
}

.outline-resizer:hover {
  background: var(--accent-orange);
}

.outline-title {
  padding: 0 12px 8px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.outline-empty {
  padding: 16px 12px;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.5;
}

.outline-empty-title {
  color: var(--text-primary);
  font-weight: 600;
  margin-bottom: 4px;
}

.outline-empty-hint {
  color: var(--text-secondary);
}

.outline-item {
  padding: 4px 12px;
  font-size: 12px;
  color: var(--text-secondary);
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: background 0.15s, color 0.15s;
}

.outline-item:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.outline-item.active {
  color: var(--accent-orange);
  background: var(--bg-hover);
}

.outline-item.level-1 {
  padding-left: 12px;
  font-weight: 600;
  color: var(--text-primary);
}

.outline-item.level-2 {
  padding-left: 18px;
}

.outline-item.level-3 {
  padding-left: 26px;
  font-size: 11px;
}

.outline-item.level-4 {
  padding-left: 34px;
  font-size: 11px;
}

.outline-item.level-5 {
  padding-left: 42px;
  font-size: 11px;
}

.outline-item.level-6 {
  padding-left: 50px;
  font-size: 11px;
}

.preview-error {
  color: var(--text-secondary);
  font-size: 14px;
  padding: 20px;
  text-align: center;
}
</style>
