// 用户管理 composable —— 模块级单例（与 useEntities 同范式）
//
// 设计依据：未公开的设计文档 §3
//
// 职责：
// - user/list + client/list 并行拉取，join 派生在线状态（online/onlineSeconds）
// - CRUD 动作：create/update/delete 成功后 refresh；resetPassword 不 refresh
//   （用户列表无密码字段，无可见变化）
// - 错误不吞：全部 throw 给调用方（View 层统一 toast describeUserError）
// - onMounted 惰性加载：首个消费组件挂载时自动 refresh 一次（一次性守卫，
//   多组件共享单例不重复拉取；非组件上下文如单测不注册，由调用方显式 refresh）

import { getCurrentInstance, onMounted, ref } from 'vue'
import { userApi, type UserInfo } from '@/api/user'

export interface UserRow extends UserInfo {
  /** join 派生：在线 = client/list 命中（id = username 且 state = connected） */
  online: boolean
  /** join 派生：在线时长秒（online 为 false 时无意义） */
  onlineSeconds: number
}

// ── 模块级单例状态 ──

const users = ref<UserRow[]>([])
const loading = ref(false)

async function refresh(): Promise<void> {
  loading.value = true
  try {
    // 并行两源；client/list 失败不阻断用户列表（在线列降级为全灰）
    const [{ users: list }, clientsResult] = await Promise.all([
      userApi.list(),
      userApi.listClients().catch(() => null),
    ])
    // scope 档案 join（权限体系 PR-2：纯身份化后 user/list 不含 scope，档案归
    // #core-auth 经 scope/get 按用户名取）；单用户失败降级空数组，不阻断整表
    const scopes = await Promise.all(
      list.map((u) =>
        userApi.getScope(u.username).then((r) => r.scope).catch(() => [] as string[]),
      ),
    )
    users.value = list.map((u, i) => {
      const c = clientsResult?.find((c) => c.id === u.username && c.state === 'connected')
      return { ...u, scope: scopes[i], online: !!c, onlineSeconds: c?.connected_at ?? 0 }
    })
  } catch (err) {
    // 主 list 失败（断连窗口）：调用方 onMounted 裸挂，throw 会进 ViewErrorBoundary
    console.warn('[users] refresh failed:', err)
  } finally {
    loading.value = false
  }
}

async function createUser(params: { username: string; password: string; displayName?: string }): Promise<void> {
  await userApi.create(params)
  await refresh()
}

/** v2：patch 更新（displayName/scope 至少一个，由调用方 Dialog 保证） */
async function updateUser(params: { username: string; displayName?: string; scope?: string[] }): Promise<void> {
  await userApi.update(params)
  await refresh()
}

async function deleteUser(username: string): Promise<void> {
  await userApi.remove(username)
  await refresh()
}

/** 管理员重置他人口令（#core-auth 编排）。成功后不 refresh：列表无密码字段，无可见变化 */
async function resetPassword(username: string, newPassword: string): Promise<void> {
  await userApi.resetPassword(username, newPassword)
}

/** 自服务改密（#core-user，对象=调用方；成功吊销自己全部会话——调用方负责后续登出引导） */
async function changeMyPassword(newPassword: string): Promise<void> {
  await userApi.updatePassword(newPassword)
}

// ── 组合式入口 ──

// 惰性加载一次性守卫：首个消费组件挂载时自动 refresh
let lazyLoaded = false

export function useUsers() {
  if (!lazyLoaded && getCurrentInstance()) {
    lazyLoaded = true
    onMounted(() => {
      void refresh()
    })
  }
  return { users, loading, refresh, createUser, updateUser, deleteUser, resetPassword, changeMyPassword }
}

// DEV 调试钩子（同 __melonEntities 先例）：e2e 用 app 同源实例
if (import.meta.env.DEV) {
  ;(window as any).__melonUsers = { users, refresh }
}
