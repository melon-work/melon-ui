<template>
  <div class="help-docs">
    <aside class="help-nav">
      <div class="help-nav-title">Melon 开发文档</div>
      <div class="help-nav-scroll">
        <template v-for="ch in chapters" :key="ch.id">
          <div
            class="chapter-item"
            :class="{ active: ch.id === activeId }"
            :title="ch.title"
            @click="selectChapter(ch.id)"
          >
            <span class="chapter-index">{{ ch.index }}</span>
            <span class="chapter-title">{{ ch.title }}</span>
          </div>
          <template v-if="ch.id === activeId">
            <div
              v-for="h in activeOutline"
              :key="h.id"
              class="nav-heading"
              :class="['level-' + h.level, { active: activeHeadingId === h.id }]"
              :title="h.text"
              @click="scrollToHeading(h.id)"
            >
              {{ h.text }}
            </div>
          </template>
        </template>
      </div>
    </aside>

    <div ref="contentContainer" class="help-content" @scroll="onContentScroll">
      <div v-if="loading" class="help-state">加载中…</div>
      <div v-else-if="loadError" class="help-state help-state-error">{{ loadError }}</div>
      <div v-else-if="chapters.length === 0" class="help-state">
        未找到文档贡献——请确认 #melon-help 插件已安装、且其 docs 贡献未被禁用
      </div>
      <div v-else ref="contentBody" class="markdown-body" v-html="sanitizedHtml" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import { contributionApi } from '@/api/contribution'

// 帮助内容来自 #melon-help 插件的 docs 贡献域（供给层对 contributionDir 实时
// 读盘）。视图本身仍是前端内建组件——#melon-help 以 ui.views(component) 引用
// 并注册"文档"入口：未装插件时入口不存在；装了但贡献被禁用时显示空态。

interface HelpChapter {
  id: string
  index: string
  title: string
  markdown: string
}

const chapters = ref<HelpChapter[]>([])
const loading = ref(true)
const loadError = ref('')

onMounted(async () => {
  try {
    const { contributions } = await contributionApi.contributions('docs')
    const list: Omit<HelpChapter, 'index'>[] = []
    for (const c of contributions) {
      for (const e of c.entries) {
        // 章节条目为树形（docs/<章id>/chapter.md）；单文件条目取首文件兜底
        const file = e.files?.find((f) => f.path === 'chapter.md') ?? e.files?.[0]
        if (!file) continue
        const markdown = file.content
        const titleMatch = markdown.match(/^#\s+(.+)$/m)
        list.push({
          id: e.id,
          title: titleMatch ? titleMatch[1].trim() : e.id,
          markdown,
        })
      }
    }
    list.sort((a, b) => a.id.localeCompare(b.id))
    chapters.value = list.map((c, i) => {
      const prefix = c.id.match(/^(\d{2})[-_]/)
      return { ...c, index: prefix ? prefix[1] : String(i + 1).padStart(2, '0') }
    })
    activeId.value = chapters.value[0]?.id ?? ''
  } catch (err: any) {
    loadError.value = `文档加载失败：${err?.message ?? err}`
  } finally {
    loading.value = false
  }
})

const activeId = ref('')
const activeHeadingId = ref('')
const contentContainer = ref<HTMLDivElement | null>(null)
const contentBody = ref<HTMLDivElement | null>(null)

const activeChapter = computed(
  () => chapters.value.find((c) => c.id === activeId.value) ?? chapters.value[0]
)

// 章内大纲只展示 H2/H3，保持导航紧凑
const activeOutline = computed(() => {
  const headings: { id: string; level: number; text: string }[] = []
  const lines = (activeChapter.value?.markdown ?? '').split(/\r?\n/)
  for (const line of lines) {
    const match = line.match(/^(#{1,6})\s+(.+)$/)
    if (match) {
      const level = match[1].length
      if (level >= 2 && level <= 3) {
        headings.push({ id: headingId(match[2].trim()), level, text: match[2].trim() })
      }
    }
  }
  return headings
})

function headingId(text: string): string {
  return (
    'heading-' +
    text
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/[^\w一-龥-]/g, '')
  )
}

// 渲染 HTML 并给 H1-H6 注入 id（同 MarkdownPreview 模式），DOMPurify 消毒
const sanitizedHtml = computed(() => {
  const md = activeChapter.value?.markdown ?? ''
  if (!md) return ''
  const html = marked.parse(md, { async: false }) as string
  const withIds = html.replace(
    /<h([1-6])([^>]*)>([^<]+)<\/h\1>/g,
    (_, level, attrs, text) => {
      const id = headingId(text)
      return `<h${level}${attrs} id="${id}">${text}</h${level}>`
    }
  )
  return DOMPurify.sanitize(withIds, { ADD_ATTR: ['id'] })
})

function selectChapter(id: string) {
  if (id === activeId.value) return
  activeId.value = id
  activeHeadingId.value = ''
  nextTick(() => {
    if (contentContainer.value) contentContainer.value.scrollTop = 0
  })
}

function escapeSelector(id: string): string {
  if (typeof CSS !== 'undefined' && CSS.escape) {
    return CSS.escape(id)
  }
  return id.replace(/([!"#$%&'()*+,.\/:;<=>?@[\\\]^`{|}~])/g, '\\$1')
}

function scrollToHeading(id: string) {
  activeHeadingId.value = id
  nextTick(() => {
    const container = contentContainer.value
    const body = contentBody.value
    if (!container || !body) return
    const el = body.querySelector(`#${escapeSelector(id)}`) as HTMLElement | null
    if (!el) return
    const top = Math.max(0, el.offsetTop - 12)
    try {
      container.scrollTo({ top, behavior: 'smooth' })
    } catch {
      container.scrollTop = top
    }
  })
}

function onContentScroll() {
  if (!contentBody.value || activeOutline.value.length === 0) return
  const headings = Array.from(
    contentBody.value.querySelectorAll('h1, h2, h3, h4, h5, h6')
  ) as HTMLElement[]
  const container = contentContainer.value
  if (!container) return
  const containerRect = container.getBoundingClientRect()

  let currentId = ''
  for (const h of headings) {
    if (h.getBoundingClientRect().top <= containerRect.top + 8) {
      currentId = h.id
    } else {
      break
    }
  }
  if (currentId && activeOutline.value.some((o) => o.id === currentId)) {
    activeHeadingId.value = currentId
  }
}
</script>

<style scoped>
.help-docs {
  height: 100%;
  display: flex;
  overflow: hidden;
  background: var(--bg-darkest);
}

.help-nav {
  width: 232px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg-dark);
  border-right: 1px solid var(--border-color);
}

.help-nav-title {
  flex-shrink: 0;
  padding: 12px 12px 10px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-bright);
  border-bottom: 1px solid var(--border-color);
}

.help-nav-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 6px 0 12px;
}

/* 深色滚动条，与 MarkdownPreview 保持一致 */
.help-nav-scroll::-webkit-scrollbar,
.help-content::-webkit-scrollbar { width: 8px; height: 8px; }
.help-nav-scroll::-webkit-scrollbar-track,
.help-content::-webkit-scrollbar-track { background: transparent; }
.help-nav-scroll::-webkit-scrollbar-thumb,
.help-content::-webkit-scrollbar-thumb {
  background: var(--bg-lighter);
  border-radius: 4px;
}
.help-nav-scroll::-webkit-scrollbar-thumb:hover,
.help-content::-webkit-scrollbar-thumb:hover { background: #5a5d5f; }

.chapter-item {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 6px 12px;
  font-size: 12px;
  color: var(--text-secondary);
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.chapter-item:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.chapter-item.active {
  background: var(--bg-hover);
  color: var(--accent-orange);
  font-weight: 600;
}

.chapter-index {
  flex-shrink: 0;
  font-family: 'JetBrains Mono', 'Fira Code', 'Consolas', monospace;
  font-size: 11px;
  opacity: 0.75;
}

.chapter-title {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nav-heading {
  padding: 3px 12px 3px 34px;
  font-size: 11px;
  color: var(--text-secondary);
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: background 0.15s, color 0.15s;
}

.nav-heading.level-3 {
  padding-left: 46px;
}

.nav-heading:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

.nav-heading.active {
  color: var(--accent-orange);
}

.help-content {
  flex: 1;
  min-width: 0;
  overflow: auto;
}

/* 阅读版心：layout.contentWidthMode=full 时根节点写 --content-max-width:none 放开（居中缺省回落 860px） */
.help-state {
  max-width: var(--content-max-width, 860px);
  margin: 0 auto;
  padding: 48px 32px;
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.6;
}

.help-state-error {
  color: var(--accent-orange);
}

.markdown-body {
  max-width: var(--content-max-width, 860px);
  margin: 0 auto;
  padding: 24px 32px 48px;
  color: var(--text-primary);
  line-height: 1.6;
  font-size: 14px;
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
</style>
