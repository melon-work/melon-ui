<template>
  <div ref="container" class="image-preview" @wheel.ctrl.prevent="onWheel">
    <div v-if="error" class="preview-error">{{ error }}</div>
    <img
      v-else-if="dataUrl"
      ref="imgRef"
      :src="dataUrl"
      :style="imgStyle"
      alt="image preview"
      @load="onLoad"
      @error="onImgError"
    />
    <div v-else class="preview-loading">加载中…</div>

    <div class="preview-toolbar">
      <button @click="scale = 1">1:1</button>
      <button @click="fit">适应</button>
      <button @click="zoomOut">−</button>
      <span class="zoom-level">{{ Math.round(scale * 100) }}%</span>
      <button @click="zoomIn">+</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch, nextTick } from 'vue'
import { fsApi, downloadFile, binaryPreviewRejectReason } from '@/api/fs'

interface ImagePreviewData {
  filePath?: string
  title?: string
}

const props = defineProps<{
  data?: ImagePreviewData | null
}>()

const container = ref<HTMLDivElement | null>(null)
const imgRef = ref<HTMLImageElement | null>(null)
const dataUrl = ref<string>('')
const error = ref<string>('')
const scale = ref<number>(1)
const naturalWidth = ref<number>(0)
const naturalHeight = ref<number>(0)

const ZOOM_STEP = 0.2
const MIN_SCALE = 0.2
const MAX_SCALE = 5

function getMimeType(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase() || ''
  switch (ext) {
    case 'png':
      return 'image/png'
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg'
    case 'gif':
      return 'image/gif'
    case 'svg':
      return 'image/svg+xml'
    case 'webp':
      return 'image/webp'
    default:
      return 'image/png'
  }
}

async function loadImage() {
  const filePath = props.data?.filePath
  if (!filePath) {
    error.value = '未指定图片路径'
    return
  }

  error.value = ''
  dataUrl.value = ''
  scale.value = 1
  naturalWidth.value = 0
  naturalHeight.value = 0

  // 大小预检（PR #332 模式）：超 11MiB 的图片预览内存峰值不可接受，前置
  // 拦截省一次注定失败的全量读取往返；stat 失败不拦（后端兜底）
  try {
    const st: any = await fsApi.stat(filePath)
    const reason = binaryPreviewRejectReason(st?.size)
    if (reason) {
      error.value = reason
      return
    }
  } catch {
    /* stat 不可用不阻断（后端兜底双保险） */
  }

  try {
    const dl = await downloadFile(filePath)
    const bytes = dl.bytes
    const mime = getMimeType(filePath)
    // Uint8Array → data URL（base64）：小图片路径，避免 Blob URL 的 revoke 管理
    let binary = ''
    const CHUNK = 0x8000
    for (let i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
    }
    dataUrl.value = `data:${mime};base64,${btoa(binary)}`
  } catch (err: any) {
    error.value = err?.message || '图片加载失败'
  }
}

const imgStyle = computed(() => {
  if (scale.value === 1 && naturalWidth.value > 0) {
    return {
      width: `${naturalWidth.value}px`,
      height: `${naturalHeight.value}px`,
      maxWidth: 'none',
      maxHeight: 'none',
    }
  }
  return {
    transform: `scale(${scale.value})`,
    transformOrigin: 'center center',
    maxWidth: '100%',
    maxHeight: '100%',
  }
})

function onLoad() {
  if (imgRef.value) {
    naturalWidth.value = imgRef.value.naturalWidth
    naturalHeight.value = imgRef.value.naturalHeight
  }
}

function onImgError() {
  error.value = '图片解码失败'
}

function zoomIn() {
  scale.value = Math.min(scale.value + ZOOM_STEP, MAX_SCALE)
}

function zoomOut() {
  scale.value = Math.max(scale.value - ZOOM_STEP, MIN_SCALE)
}

function fit() {
  scale.value = 1
  nextTick(() => {
    if (!container.value || !imgRef.value || naturalWidth.value === 0) return
    const containerW = container.value.clientWidth
    const containerH = container.value.clientHeight
    const ratioW = containerW / naturalWidth.value
    const ratioH = containerH / naturalHeight.value
    scale.value = Math.min(ratioW, ratioH, 1)
  })
}

function onWheel(e: WheelEvent) {
  if (e.ctrlKey) {
    e.preventDefault()
    if (e.deltaY < 0) {
      zoomIn()
    } else {
      zoomOut()
    }
  }
}

watch(() => props.data?.filePath, loadImage, { immediate: false })

onMounted(() => {
  loadImage()
})
</script>

<style scoped>
.image-preview {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-darkest);
  position: relative;
  overflow: auto;
  min-width: 0;
  min-height: 0;
}

/* 深色滚动条，与 Left/Right/Bottom 面板保持一致 */
.image-preview::-webkit-scrollbar { width: 8px; height: 8px; }
.image-preview::-webkit-scrollbar-track { background: transparent; }
.image-preview::-webkit-scrollbar-thumb {
  background: var(--bg-lighter);
  border-radius: 4px;
}
.image-preview::-webkit-scrollbar-thumb:hover { background: #5a5d5f; }

.image-preview img {
  display: block;
  object-fit: contain;
  transition: transform 0.1s ease;
}

.preview-loading {
  color: var(--text-secondary);
  font-size: 14px;
}

.preview-error {
  color: var(--text-secondary);
  font-size: 14px;
  padding: 20px;
  text-align: center;
}

.preview-toolbar {
  position: absolute;
  bottom: 12px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  background: var(--bg-dark);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  z-index: 10;
}

.preview-toolbar button {
  background: transparent;
  border: none;
  color: var(--text-primary);
  font-size: 12px;
  padding: 4px 8px;
  border-radius: 3px;
  cursor: pointer;
  line-height: 1;
}

.preview-toolbar button:hover {
  background: var(--bg-hover);
}

.zoom-level {
  color: var(--text-secondary);
  font-size: 12px;
  min-width: 40px;
  text-align: center;
  user-select: none;
}
</style>
