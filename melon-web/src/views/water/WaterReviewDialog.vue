<script setup lang="ts">
// ── turn diff 审查 dialog：checkpoint ↔ 当前工作区逐文件对照 + 恢复确认 ──
// DialogManager 经 DialogInstance.params 透传（ResetPasswordDialog 同款 defineProps 模式）。
// 旧侧：water/checkpoint/fileContent（git2 read_blob）；新侧：#core-fs fsApi.readFile
// （diff 返回的 path 相对会话 rootPath——WaterSession.rootPath 即工作区根，拼绝对路径后读取）。
import { computed, onMounted, ref } from 'vue'
import { waterApi } from '../../api/water'
import { fsApi } from '../../api/fs'
import { emitViewAction } from '../../composables/useEventBus'
import { useWater } from '../../composables/useWater'
import WaterDiffEditor from './components/WaterDiffEditor.vue'

const props = defineProps<{ params?: { sessionId: string; checkpointId: string; title?: string } }>()
const water = useWater()

const files = ref<{ path: string; diff: string }[]>([])
const selected = ref('')
const original = ref('')
const modified = ref('')
const loading = ref(false)
const restoring = ref(false)
const error = ref('')

const sessionId = computed(() => props.params?.sessionId ?? '')
const checkpointId = computed(() => props.params?.checkpointId ?? '')
const rootPath = computed(() => water.sessionMetaOf(sessionId.value)?.rootPath ?? '')

function toAbsolute(path: string): string {
  if (/^([a-zA-Z]:[\\/]|\/)/.test(path)) return path
  const root = rootPath.value
  if (!root) return path
  const sep = root.includes('\\') ? '\\' : '/'
  return root.replace(/[\\/]+$/, '') + sep + path.replace(/^[\\/]+/, '')
}

onMounted(async () => {
  loading.value = true
  try {
    const r = await waterApi.checkpointDiff(sessionId.value, checkpointId.value)
    files.value = r.files ?? []
    if (files.value.length) await select(files.value[0].path)
  } catch (e: any) {
    error.value = e?.message ?? '加载 diff 失败'
  } finally {
    loading.value = false
  }
})

async function select(path: string) {
  selected.value = path
  original.value = ''
  modified.value = ''
  error.value = ''
  // 双侧独立容错：文件在 checkpoint 后新增（旧侧失败）或被删（新侧失败）——单侧 diff 降级
  const [oldR, newR] = await Promise.allSettled([
    waterApi.checkpointFileContent(sessionId.value, checkpointId.value, path),
    fsApi.readFile(toAbsolute(path)),
  ])
  original.value = oldR.status === 'fulfilled' ? oldR.value.content ?? '' : ''
  modified.value = newR.status === 'fulfilled' ? newR.value.content ?? '' : ''
  if (oldR.status === 'rejected' || newR.status === 'rejected') {
    const reasons = [oldR, newR]
      .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
      .map((r) => r.reason?.message ?? String(r.reason))
    error.value = `部分内容加载失败（单侧对照）：${reasons.join('；')}`
  }
}

async function onRestore() {
  if (restoring.value) return
  restoring.value = true
  try {
    await waterApi.checkpointRestore(sessionId.value, checkpointId.value)
    close()
  } catch (e: any) {
    error.value = e?.message ?? '恢复失败'
  } finally {
    restoring.value = false
  }
}

function close() {
  emitViewAction({ viewId: 'water-review-dialog', action: 'close' })
}
</script>

<template>
  <div class="water-review">
    <div class="wr-body">
      <aside class="wr-files">
        <div class="wr-files-title">变更文件（{{ files.length }}）</div>
        <div v-if="loading" class="wr-hint">加载中…</div>
        <div
          v-for="f in files" :key="f.path"
          class="wr-file" :class="{ active: selected === f.path }"
          @click="select(f.path)"
        >{{ f.path }}</div>
      </aside>
      <main class="wr-diff">
        <WaterDiffEditor v-if="selected" :path="selected" :original="original" :modified="modified" />
        <div v-else class="wr-hint">{{ loading ? '' : '选择左侧文件查看对照' }}</div>
      </main>
    </div>
    <footer class="wr-footer">
      <span v-if="error" class="wr-error">{{ error }}</span>
      <span class="wr-meta">{{ checkpointId }}</span>
      <button class="wr-btn" @click="close">关闭</button>
      <button class="wr-btn primary" :disabled="restoring" @click="onRestore">
        {{ restoring ? '恢复中…' : '回滚到此 checkpoint' }}
      </button>
    </footer>
  </div>
</template>

<style scoped>
.water-review { display: flex; flex-direction: column; height: 100%; }
.wr-body { flex: 1; display: flex; min-height: 0; }
.wr-files { width: 220px; flex-shrink: 0; border-right: 1px solid var(--border-color); overflow-y: auto; padding: 8px; }
.wr-files-title { font-size: 12px; color: var(--text-secondary); margin-bottom: 6px; }
.wr-file { font-size: 12px; padding: 4px 6px; border-radius: 4px; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wr-file:hover { background: var(--bg-hover); }
.wr-file.active { background: var(--bg-light); color: var(--text-bright); }
.wr-diff { flex: 1; min-width: 0; }
.wr-hint { color: var(--text-secondary); padding: 16px; text-align: center; font-size: 12px; }
.wr-footer { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-top: 1px solid var(--border-color); }
.wr-error { color: var(--accent-red, #f14c4c); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wr-meta { margin-left: auto; font-size: 11px; color: var(--text-secondary); }
.wr-btn { padding: 5px 14px; font-size: 12px; border-radius: 4px; border: 1px solid var(--border-color); background: var(--bg-dark); color: var(--text-primary); cursor: pointer; }
.wr-btn:hover { background: var(--bg-hover); color: var(--text-bright); }
.wr-btn.primary { background: var(--accent-blue, #3794ff); border-color: transparent; color: #fff; }
.wr-btn:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
