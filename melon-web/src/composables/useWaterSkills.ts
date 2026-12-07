// water 技能目录面板 composable —— 模块级单例（与 useWaterMemory 同范式）
//
// 职责：
// - skills/status 拉取（#water-skills；管理面与项目解耦——未开工作区时
//   project 层计空、user/contributed 照常供出，面板不再整体空态）
// - 写面仅 per-skill disable（skills/setDisabled，按名禁用/恢复，写透 #core-config）
// - 错误不吞：throw 给调用方（View 层统一 pushNotification）
// - onMounted 惰性加载一次性守卫（多组件共享单例不重复拉取）

import { getCurrentInstance, onMounted, ref, watch } from 'vue'
import { waterApi, type SkillsStatus } from '@/api/water'
import { useWater } from './useWater'

// ── 模块级单例状态 ──

const status = ref<SkillsStatus | null>(null)
const loading = ref(false)

/** 面板数据源根（工作会话模式）：跟随当前活跃会话的主目录；无活跃会话回落当前工作区 */
const { panelRoot } = useWater()

async function refresh(): Promise<void> {
  loading.value = true
  try {
    status.value = await waterApi.skillsStatus(panelRoot.value || undefined)
  } finally {
    loading.value = false
  }
}

/** 按名禁用/恢复（同名所有来源一并生效；名字校验在 user/contributed/project 可见层）——成功后重拉 status */
async function setDisabled(name: string, disabled: boolean): Promise<void> {
  await waterApi.skillsSetDisabled({ rootPath: panelRoot.value || undefined, name, disabled })
  await refresh()
}

// 活跃会话/工作区切换后自动重拉（project 层计数与遮蔽关系随之更新）
watch(panelRoot, () => {
  void refresh()
})

// ── 组合式入口 ──

// 惰性加载一次性守卫：首个消费组件挂载时自动 refresh
let lazyLoaded = false

export function useWaterSkills() {
  if (!lazyLoaded && getCurrentInstance()) {
    lazyLoaded = true
    onMounted(() => {
      void refresh()
    })
  }
  return {
    status, loading, rootPath: panelRoot,
    refresh, setDisabled,
  }
}
