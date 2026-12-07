<script setup lang="ts">
// ── 屏幕实时预览面板（P2 live view）：显示器选择 + 1s 轮询内存帧 ──
// 只读观察面：走 computer/liveFrame（非工具链，无审批、不落盘）；
// overlay 可切换——开启时与模型所见坐标参照一致，便于人机对照。
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { usecomputerApi, type UsecomputerDisplay } from '@/api/water'
import { pushNotification } from '@/composables/useNotifications'

const displays = ref<UsecomputerDisplay[]>([])
const display = ref(0)
const overlay = ref(false)
const paused = ref(false)
const frameSrc = ref('')
const frameDims = ref('')
const latencyMs = ref(0)
let timer: ReturnType<typeof setInterval> | null = null
let inFlight = false
let errNotified = false

async function loadDisplays() {
  try {
    const r = await usecomputerApi.displays()
    displays.value = r.displays ?? []
    const primary = displays.value.find((d) => d.primary)
    display.value = primary ? primary.index : (displays.value[0]?.index ?? 0)
  } catch (e) {
    pushNotification('error', `显示器枚举失败: ${String(e)}`)
  }
}

async function pullFrame() {
  if (inFlight || paused.value || displays.value.length === 0) return
  inFlight = true
  const t0 = performance.now()
  try {
    const f = await usecomputerApi.liveFrame({ display: display.value, maxWidth: 960, overlay: overlay.value })
    frameSrc.value = `data:${f.mediaType};base64,${f.image}`
    frameDims.value = `${f.width}x${f.height}`
    latencyMs.value = Math.round(performance.now() - t0)
    errNotified = false
  } catch (e) {
    if (!errNotified) {
      // 只提示一次：预览失败常为环境性（无交互桌面/平台不支持），轮询继续静默重试
      pushNotification('warning', `屏幕预览失败: ${String(e)}`)
      errNotified = true
    }
  } finally {
    inFlight = false
  }
}

function onDisplayChange() {
  frameSrc.value = ''
  void pullFrame()
}

onMounted(async () => {
  await loadDisplays()
  await pullFrame()
  timer = setInterval(() => void pullFrame(), 1000)
})
onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
})
</script>

<template>
  <div class="uc-live">
    <div class="uc-toolbar">
      <label>
        显示器
        <select v-model.number="display" @change="onDisplayChange">
          <option v-for="d in displays" :key="d.index" :value="d.index">
            #{{ d.index }} {{ d.width }}x{{ d.height }}{{ d.primary ? '（主）' : '' }}
          </option>
        </select>
      </label>
      <label class="uc-check">
        <input type="checkbox" v-model="overlay" @change="onDisplayChange" />
        坐标网格
      </label>
      <button class="btn" @click="paused = !paused">{{ paused ? '恢复' : '暂停' }}</button>
      <span class="uc-status">{{ frameDims }} · {{ latencyMs }}ms · {{ paused ? '已暂停' : '1fps' }}</span>
    </div>
    <div class="uc-frame">
      <img v-if="frameSrc" :src="frameSrc" alt="screen live" />
      <div v-else class="uc-empty">{{ displays.length ? '加载中…' : '无可用显示器（或非 Windows 交互会话）' }}</div>
    </div>
  </div>
</template>

<style scoped>
.uc-live { display: flex; flex-direction: column; height: 100%; gap: 6px; font-size: 12px; color: var(--text-primary); }
.uc-toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.uc-toolbar select { margin-left: 4px; padding: 1px 4px; background: var(--bg-dark); color: inherit; border: 1px solid var(--border-color); border-radius: 3px; }
.uc-check { display: flex; align-items: center; gap: 4px; }
.uc-status { margin-left: auto; color: var(--text-secondary); }
.btn { padding: 2px 10px; border-radius: 4px; border: 1px solid var(--border-color); background: transparent; color: inherit; cursor: pointer; }
.uc-frame { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; background: var(--bg-dark); border: 1px solid var(--border-color); border-radius: 6px; overflow: hidden; }
.uc-frame img { max-width: 100%; max-height: 100%; object-fit: contain; }
.uc-empty { color: var(--text-secondary); }
</style>
