// 贡献点统一管理面板 composable —— 模块级单例（照 useWaterTools 范式）
//
// 职责：
// - 三面拉取：info/extensionPoints（发现）+ 逐扩展点 info/contributions（供给，
//   已滤除被关条目）+ info/contributionSwitches（禁用清单——被关条目供给不可见，
//   凭此合并出关闭态行）
// - 框架根源开关写路径（info/contributionSetEnabled；写后全量重拉）
// - 加载失败就地 pushNotification（调用方均 void 丢弃返回值，throw 只会变
//   unhandled rejection / 断连窗口挂载时进 ViewErrorBoundary 占位）
// - onMounted 惰性加载一次性守卫

import { computed, getCurrentInstance, onMounted, ref } from 'vue'
import {
  contributionApi,
  type EntityContributions,
  type ExtensionPointOwner,
} from '@/api/contribution'
import { pushNotification } from './useNotifications'

/** 统一行形状：供给条目与禁用清单合并后的投影（身份三元组 + 展示态） */
export interface ContributionRow {
  extensionPoint: string
  contributor: string
  id: string
  state: string
  content: string
  disabled: boolean
}

const extensionPoints = ref<ExtensionPointOwner[]>([])
/** 逐扩展点的供给（key=extensionPoint） */
const supplies = ref<Record<string, EntityContributions[]>>({})
const disabledKeys = ref<Set<string>>(new Set())
const loading = ref(false)

const rowKey = (ext: string, contributor: string, id: string) => `${ext}|${contributor}|${id}`

async function refresh(): Promise<void> {
  loading.value = true
  try {
    const [eps, sw] = await Promise.all([
      contributionApi.extensionPoints(),
      contributionApi.switches(),
    ])
    const extList = eps.extensionPoints ?? []
    const lists = await Promise.all(
      extList.map((e) => contributionApi.contributions(e.extensionPoint)),
    )
    const nextSupplies: Record<string, EntityContributions[]> = {}
    extList.forEach((e, i) => {
      nextSupplies[e.extensionPoint] = lists[i]?.contributions ?? []
    })
    extensionPoints.value = extList
    supplies.value = nextSupplies
    disabledKeys.value = new Set(
      (sw.disabled ?? []).map((d) => rowKey(d.extensionPoint, d.contributor, d.id)),
    )
  } catch (err) {
    // 加载失败就地通知：调用方（onMounted / headerActions refresh）均 void 丢弃
    // 返回值，throw 只会变成 unhandled rejection / 进 ViewErrorBoundary 占位
    pushNotification('error', `加载贡献点失败: ${err instanceof Error ? err.message : String(err)}`, { source: 'contributions' })
  } finally {
    loading.value = false
  }
}

/** 全部行（供给条目 ∪ 禁用条目——被关条目仅存在于禁用清单，state 取 'Disabled'） */
const rows = computed<ContributionRow[]>(() => {
  const seen = new Map<string, ContributionRow>()
  for (const [ext, contribs] of Object.entries(supplies.value)) {
    for (const c of contribs) {
      for (const e of c.entries) {
        seen.set(rowKey(ext, c.contributor, e.id), {
          extensionPoint: ext,
          contributor: c.contributor,
          id: e.id,
          state: c.state,
          content: e.content,
          disabled: false,
        })
      }
    }
  }
  for (const key of disabledKeys.value) {
    if (seen.has(key)) {
      const row = seen.get(key)!
      row.disabled = true
    } else {
      const [ext, contributor, id] = key.split('|')
      seen.set(key, {
        extensionPoint: ext,
        contributor,
        id,
        state: 'Disabled',
        content: '',
        disabled: true,
      })
    }
  }
  return [...seen.values()]
})

const contributorCount = computed(() => new Set(rows.value.map((r) => r.contributor)).size)
const disabledCount = computed(() => rows.value.filter((r) => r.disabled).length)

/** 框架根源开关（写后全量重拉——禁用条目从供给消失、出现在禁用清单） */
async function setEnabled(row: ContributionRow, enabled: boolean): Promise<void> {
  await contributionApi.setEnabled(row.contributor, row.extensionPoint, row.id, enabled)
  await refresh()
}

let lazyLoaded = false

export function useContributions() {
  if (!lazyLoaded && getCurrentInstance()) {
    lazyLoaded = true
    onMounted(() => {
      void refresh()
    })
  }
  return {
    extensionPoints, loading,
    rows, contributorCount, disabledCount,
    refresh, setEnabled,
  }
}
