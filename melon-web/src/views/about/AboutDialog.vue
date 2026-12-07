<template>
  <div class="about-dialog">
    <div class="about-logo">
      <img class="logo-icon" :src="watermelonLogo" alt="Melon" />
      <div class="logo-text">Melon Work</div>
    </div>
    <p class="about-version">版本 {{ MELON_VERSION }}（{{ MELON_BUILD_ID }}）</p>
    <p v-if="backendVersion" class="about-backend">后端版本 {{ backendVersion }}</p>
    <p class="about-desc">基于 AI Harness 的插件化 Web IDE——前后端分离，Web / 桌面 / 移动多端接入，能力随插件扩展。</p>
    <p class="about-copyright">&copy; 2026 Melon Work Team. All rights reserved.</p>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import watermelonLogo from '@/assets/watermelon-mascot-128.png'
import { MELON_VERSION, MELON_BUILD_ID } from '@/version'
import { useEntities } from '@/composables/useEntities'

/**
 * 后端（宿主）版本：取实体列表里宿主实体的 version——现成的数据，与 /healthz、sys/version
 * 是同一个软件版本（未公开的设计文档 §4.4）。前端与后端各自发版，所以要分开显示。
 *
 * useEntities 不会自己拉取，这里要调 refresh()。取不到宿主实体时（未连上、无权限、
 * 列表里没有 host）这一行不显示，关于页其余部分照常。
 */
const backendVersion = ref('')

onMounted(async () => {
  const { entities, refresh } = useEntities()
  try {
    await refresh()
  } catch {
    return
  }
  const host = entities.value.find((e) => e.type === 'host')
  backendVersion.value = typeof host?.version === 'string' ? host.version : ''
})
</script>

<style scoped>
.about-dialog { text-align: center; padding: 8px 4px; }
.about-logo { display: flex; align-items: center; justify-content: center; gap: 10px; margin-bottom: 12px; }
.logo-icon { width: 40px; height: 40px; border-radius: 6px; }
.logo-text { font-size: 18px; font-weight: 700; color: var(--text-bright); }
.about-version { font-size: 12px; color: var(--text-secondary); margin-bottom: 8px; }
.about-backend { font-size: 12px; color: var(--text-secondary); margin-bottom: 8px; }
.about-desc { font-size: 12px; color: var(--text-primary); line-height: 1.6; margin-bottom: 12px; }
.about-copyright { font-size: 11px; color: var(--text-secondary); }
</style>
