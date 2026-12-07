<template>
  <span class="trace-link-text">
    <template v-for="(seg, i) in segments" :key="i">
      <a
        v-if="seg.trace"
        class="trace-link"
        :title="`跳转到 ${seg.trace.filePath}:${seg.trace.lineNumber}`"
        @click="jumpToTrace(seg.trace)"
      >{{ seg.text }}</a>
      <span v-else>{{ seg.text }}</span>
    </template>
  </span>
</template>

<!-- 段渲染公共子组件（未公开的设计文档 §4 / §7）：
     文本 → findTraceMatches 拆段 → 逐 match 异步 resolveTraceTarget（stat 预校验，
     未命中保持纯文本）→ 命中段渲染 <a class="trace-link">。
     OutputView 行渲染与 TestView 失败详情共用（props 接口通用：文本 + 候选根 + 可选缓存键）。 -->
<script lang="ts">
import { reactive, ref, watch } from 'vue'
import {
  findTraceMatches,
  resolveTraceTarget,
  jumpToTrace,
  type TraceMatch,
  type ResolvedTrace,
} from '@/utils/trace-parser'

/** 渲染段：普通文本段，或携带 trace 解析结果的链接段 */
export interface TraceSegment {
  text: string
  /** 命中的原始 match（解析成功后升级为链接段） */
  match?: TraceMatch
  /** stat 预校验通过的跳转目标（存在则渲染 <a>） */
  trace?: ResolvedTrace
}

// 模块级段缓存：cacheKey（或文本本身）→ 已解析的响应式段数组，
// 避免行重渲染重复打 fs/stat RPC；命中直接复用（含已完成的 trace 字段）。
const traceSegmentCache = new Map<string, TraceSegment[]>()
const TRACE_CACHE_MAX = 2000

function trimTraceCache() {
  while (traceSegmentCache.size > TRACE_CACHE_MAX) {
    const oldest = traceSegmentCache.keys().next().value
    if (oldest === undefined) break
    traceSegmentCache.delete(oldest)
  }
}

/** 清空段缓存（output:clear 等场景调用，防陈旧缓存与内存增长） */
export function clearTraceLinkCache(): void {
  traceSegmentCache.clear()
}

/** 同步拆段：匹配区间之间的文本为普通段，命中区间为待解析段 */
function splitSegments(text: string): TraceSegment[] {
  const matches = findTraceMatches(text)
  if (matches.length === 0) return [{ text }]
  const out: TraceSegment[] = []
  let cursor = 0
  for (const m of matches) {
    if (m.start > cursor) out.push({ text: text.slice(cursor, m.start) })
    out.push({ text: text.slice(m.start, m.end), match: m })
    cursor = m.end
  }
  if (cursor < text.length) out.push({ text: text.slice(cursor) })
  return out
}
</script>

<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    /** 原始文本 */
    text: string
    /** 相对路径依序尝试的根目录（如工作区 rootPath） */
    candidateRoots?: string[]
    /** 缓存键（如行 id）；不传则以 text 本身为键（相同文本共享解析结果） */
    cacheKey?: string
    /** false 时跳过 stat 预校验（不解析则不渲染链接） */
    statCheck?: boolean
  }>(),
  { candidateRoots: () => [], statCheck: true },
)

const segments = ref<TraceSegment[]>([])
// 解析竞态令牌：text/roots 变化后，旧的在途 stat 回调不再写入
let resolveToken = 0

function cacheKeyOf(): string {
  return props.cacheKey ?? props.text
}

function rebuild() {
  resolveToken++
  const key = cacheKeyOf()
  const cached = traceSegmentCache.get(key)
  if (cached) {
    segments.value = cached
    return
  }
  const wrapped = reactive(splitSegments(props.text))
  segments.value = wrapped
  traceSegmentCache.set(key, wrapped)
  trimTraceCache()

  const token = resolveToken
  for (const seg of wrapped) {
    const m = seg.match
    if (!m) continue
    resolveTraceTarget(m, props.candidateRoots, { statCheck: props.statCheck })
      .then((resolved) => {
        if (token !== resolveToken) return
        // 命中才升级为链接段，未命中保持纯文本
        if (resolved) seg.trace = resolved
      })
      .catch(() => {
        // stat 网络异常：保持纯文本（降级为不可点击）
      })
  }
}

watch(
  () => [props.text, props.statCheck] as const,
  () => rebuild(),
  { immediate: true },
)

// candidateRoots 后到（如 OutputView 异步 getInfo 拿到 rootPath）：
// 失效本 key 缓存，用新 roots 重新解析（旧缓存可能是空 roots 下的纯文本段）
watch(
  () => props.candidateRoots,
  (_roots, oldRoots) => {
    if (_roots === oldRoots) return
    const key = cacheKeyOf()
    if (traceSegmentCache.has(key)) {
      traceSegmentCache.delete(key)
    }
    rebuild()
  },
)
</script>

<style scoped>
.trace-link-text {
  /* inline 流内随父容器 white-space 布局（output-line 为 pre-wrap） */
}

.trace-link {
  color: var(--accent-blue, #569cd6);
  cursor: pointer;
  text-decoration: none;
}

.trace-link:hover {
  text-decoration: underline;
}
</style>
