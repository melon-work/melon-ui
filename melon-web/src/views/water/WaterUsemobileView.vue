<script setup lang="ts">
// ── 手机实时预览面板（P2 live view）：设备选择 + 1s 轮询内存帧 ──
// 只读观察面：走 mobile/liveFrame（非工具链，无审批、不落盘）；
// overlay 可切换——开启时与模型所见坐标参照一致，便于人机对照。
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { usemobileApi, type MobileDevice } from '@/api/water'
import { pushNotification } from '@/composables/useNotifications'

const devices = ref<MobileDevice[]>([])
const serial = ref('')
const overlay = ref(false)
const paused = ref(false)
const frameSrc = ref('')
const frameDims = ref('')
const latencyMs = ref(0)
let timer: ReturnType<typeof setInterval> | null = null
let inFlight = false
let errNotified = false

async function loadDevices() {
  try {
    const r = await usemobileApi.devices()
    devices.value = (r.devices ?? []).filter((d) => d.state === 'device')
    if (!serial.value && devices.value.length) serial.value = devices.value[0].serial
  } catch (e) {
    pushNotification('error', `设备枚举失败: ${String(e)}`)
  }
}

async function pullFrame() {
  if (inFlight || paused.value || !serial.value) return
  inFlight = true
  const t0 = performance.now()
  try {
    const f = await usemobileApi.liveFrame({ serial: serial.value, maxWidth: 480, overlay: overlay.value })
    frameSrc.value = `data:${f.mediaType};base64,${f.image}`
    frameDims.value = `${f.width}x${f.height}`
    latencyMs.value = Math.round(performance.now() - t0)
    errNotified = false
  } catch (e) {
    if (!errNotified) {
      // 只提示一次：预览失败常为环境性（设备休眠/拔线），轮询继续静默重试
      pushNotification('warning', `手机预览失败: ${String(e)}`)
      errNotified = true
    }
  } finally {
    inFlight = false
  }
}

function onSerialChange() {
  frameSrc.value = ''
  void pullFrame()
}

onMounted(async () => {
  await loadDevices()
  await pullFrame()
  timer = setInterval(() => void pullFrame(), 1000)
})
onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
})
</script>

<template>
  <div class="um-live">
    <div class="um-toolbar">
      <label>
        设备
        <select v-model="serial" @change="onSerialChange">
          <option v-for="d in devices" :key="d.serial" :value="d.serial">
            {{ d.model ?? d.serial }}{{ d.width ? ` ${d.width}x${d.height}` : '' }}
          </option>
        </select>
      </label>
      <label class="um-check">
        <input type="checkbox" v-model="overlay" @change="onSerialChange" />
        坐标网格
      </label>
      <button class="btn" @click="paused = !paused">{{ paused ? '恢复' : '暂停' }}</button>
      <button class="btn" @click="loadDevices()">刷新</button>
      <span class="um-status">{{ frameDims }} · {{ latencyMs }}ms · {{ paused ? '已暂停' : '1fps' }}</span>
    </div>
    <div class="um-frame">
      <img v-if="frameSrc" :src="frameSrc" alt="phone live" />
      <div v-else class="um-empty">{{ devices.length ? '加载中…' : '无已连接设备（USB 调试已授权的设备会出现在此）' }}</div>
    </div>
  </div>
</template>

<style scoped>
.um-live { display: flex; flex-direction: column; height: 100%; gap: 6px; font-size: 12px; color: var(--text-primary); }
.um-toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.um-toolbar select { margin-left: 4px; padding: 1px 4px; background: var(--bg-dark); color: inherit; border: 1px solid var(--border-color); border-radius: 3px; }
.um-check { display: flex; align-items: center; gap: 4px; }
.um-status { margin-left: auto; color: var(--text-secondary); }
.btn { padding: 2px 10px; border-radius: 4px; border: 1px solid var(--border-color); background: transparent; color: inherit; cursor: pointer; }
.um-frame { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; background: var(--bg-dark); border: 1px solid var(--border-color); border-radius: 6px; overflow: hidden; }
.um-frame img { max-width: 100%; max-height: 100%; object-fit: contain; }
.um-empty { color: var(--text-secondary); }
</style>
