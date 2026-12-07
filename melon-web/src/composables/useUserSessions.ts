// 用户会话设备状态 —— 模块级单例（自 UserManagementView 未公开的设计文档 §8 内联实现抽出）
//
// UserManagementView 面板（行内「会话」展开）与 UserDetailView（main 区
// 已登录设备区段）共享同一份按 username 缓存的会话快照与吊销逻辑，
// 两处打开互不重复拉取（后开者命中缓存即时渲染，操作后各自刷新）。
//
// 语义注意：「已登录设备」= 服务端会话表快照（含断线未过期设备），非活跃连接。
// 数据通道：userApi.sessionList(username)（管理员经 #core-auth useradmin/sessionList
// 编排）/ userApi.sessionRevoke（#core-auth useradmin/sessionRevoke）。

import { ref } from 'vue'
import { userApi, describeUserError, type SessionInfo } from '@/api/user'
import { pushNotification } from './useNotifications'

/** 按 username 缓存的会话列表 */
export const sessionsOf = ref<Record<string, SessionInfo[]>>({})
/** 按 username 的加载态 */
export const sessionsLoading = ref<Record<string, boolean>>({})

/** 拉取指定用户的会话列表（失败降级空数组，不阻断调用方） */
export async function loadSessions(username: string): Promise<void> {
  sessionsLoading.value[username] = true
  try {
    const { sessions } = await userApi.sessionList(username)
    sessionsOf.value[username] = sessions
  } catch (e) {
    // 会话加载失败不阻断用户列表（区块降级为空态）
    console.warn('[UserSessions] sessionList failed:', e)
    sessionsOf.value[username] = []
  } finally {
    sessionsLoading.value[username] = false
  }
}

/** 吊销指定会话（成功后刷新该用户列表 + success toast；失败 describeUserError toast） */
export async function revokeSession(username: string, sessionId: string): Promise<void> {
  try {
    await userApi.sessionRevoke(username, sessionId)
    pushNotification('success', '已吊销该会话', { source: 'user' })
    await loadSessions(username)
  } catch (e) {
    const code = (e as { code?: number })?.code ?? 0
    const message = e instanceof Error ? e.message : String(e)
    pushNotification('error', `吊销失败：${describeUserError(code, message)}`, { source: 'user' })
  }
}

/** 组合式入口（模块级单例状态，无 onMounted 惰性加载——拉取时机由调用方决定） */
export function useUserSessions() {
  return { sessionsOf, sessionsLoading, loadSessions, revokeSession }
}
