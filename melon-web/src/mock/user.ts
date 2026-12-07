// 用户管理 Mock 处理器（权限体系 PR-2 分域后契约）：
// - #core-user：身份 + 自服务（user/list 纯身份不含 scope；自服务方法对象=调用方，
//   mock 恒为 admin）；#core-auth：管理员域编排（useradmin/* + scope/*）
// - mockCall 按 method 键派发（target 不参与），故两域方法各立键名
//
// 与登录 Mock（auth.ts）共享 mockUsers 结构化用户库（D8）：
// 「新建用户 → 登出 → 新号可登录 / 删除后不可登录」全流程闭环依赖同一 Map。
// 契约对齐 未公开的设计文档 §5.3/§5.4/§5.5：
// - 错误抛出模式照 auth.ts（Error + code 字段，mockCall catch 后 reject）
// - user/authenticate 业务失败不抛 error，返回 {valid:false}
// - client/list 返回裸数组，connected_at 为在线时长秒数（elapsed）

import { mockUsers } from './auth'

/** user/create 的 createdAt 固定基值 + 模块级自增（避免快照漂移） */
let nextCreatedAt = 1700000100

/** 参数校验失败的统一错误（-32602） */
function invalidParams(message: string): Error {
  const err: any = new Error(message)
  err.code = -32602
  return err
}

/** 目标不存在的统一错误（-32051） */
function userNotFound(): Error {
  const err: any = new Error('User not found')
  err.code = -32051
  return err
}

/** 提取身份元数据（不含 password/scope——纯身份化后 user/list 形状，§5.4） */
function toIdentity(username: string, entry: { displayName: string; createdAt: number }) {
  return { username, displayName: entry.displayName, createdAt: entry.createdAt }
}

/** 提取条目元数据（含 scope——useradmin/createUser 编排响应形状） */
function toMeta(username: string, entry: { displayName: string; createdAt: number; scope: string[] }) {
  return { username, displayName: entry.displayName, createdAt: entry.createdAt, scope: entry.scope }
}

export function userListMock() {
  // 契约：{users:[...]}，条目为纯身份（scope 档案经 scope/get 另行 join）
  return { users: [...mockUsers].map(([username, entry]) => toIdentity(username, entry)) }
}

/** scope/get（#core-auth）：读档案；无档案 = 空 scope（fail-closed 孤儿语义，§5.4） */
export function scopeGetMock(params: any) {
  const username = typeof params?.username === 'string' ? params.username : ''
  return { username, scope: mockUsers.get(username)?.scope ?? [] }
}

/** scope/set（#core-auth）：写档案（在线连接下次重连生效，§5.5） */
export function scopeSetMock(params: any) {
  const username = params?.username
  if (typeof username !== 'string' || !username) {
    throw invalidParams('Invalid params: username is required')
  }
  if (!Array.isArray(params.scope) || params.scope.length === 0) {
    throw invalidParams('Invalid scope: empty array')
  }
  const entry = mockUsers.get(username)
  if (!entry) {
    throw userNotFound()
  }
  entry.scope = [...params.scope]
  return { username, scope: entry.scope }
}

export function userCreateMock(params: any) {
  const username = params?.username
  const password = params?.password
  if (typeof username !== 'string' || !username || typeof password !== 'string' || !password) {
    throw invalidParams('Invalid params: username and password are required')
  }
  if (mockUsers.has(username)) {
    const err: any = new Error('User already exists')
    err.code = -32042
    throw err
  }
  // displayName 缺省 = username；scope 缺省 ["*"]（对齐 #core-auth useradmin/createUser 契约）
  const entry = {
    password,
    displayName: typeof params.displayName === 'string' && params.displayName ? params.displayName : username,
    scope: Array.isArray(params.scope) && params.scope.length > 0 ? params.scope : ['*'],
    createdAt: nextCreatedAt++,
  }
  mockUsers.set(username, entry)
  return toMeta(username, entry)
}

/** 管理员改他人 displayName（#core-auth useradmin/updateDisplayName） */
export function userAdminUpdateDisplayNameMock(params: any) {
  const username = params?.username
  if (typeof username !== 'string' || !username) {
    throw invalidParams('Invalid params: username is required')
  }
  if (typeof params.displayName !== 'string' || params.displayName === '') {
    throw invalidParams('Invalid displayName')
  }
  const entry = mockUsers.get(username)
  if (!entry) {
    throw userNotFound()
  }
  entry.displayName = params.displayName
  return toIdentity(username, entry)
}

/** 自服务改自己 displayName（#core-user user/update，对象=调用方；mock 恒为 admin） */
export function userUpdateSelfMock(params: any) {
  if (typeof params?.displayName !== 'string' || params.displayName === '') {
    throw invalidParams('Invalid displayName')
  }
  const entry = mockUsers.get('admin')!
  entry.displayName = params.displayName
  return toIdentity('admin', entry)
}

export function userDeleteMock(params: any) {
  const username = params?.username
  if (typeof username !== 'string' || !username) {
    throw invalidParams('Invalid params: username is required')
  }
  if (!mockUsers.has(username)) {
    throw userNotFound()
  }
  mockUsers.delete(username)
  return { deleted: true }
}

/** 管理员重置他人口令（#core-auth useradmin/resetPassword） */
export function userUpdatePasswordMock(params: any) {
  const username = params?.username
  const newPassword = params?.newPassword
  if (typeof username !== 'string' || !username || typeof newPassword !== 'string' || !newPassword) {
    throw invalidParams('Invalid params: username and newPassword are required')
  }
  const entry = mockUsers.get(username)
  if (!entry) {
    throw userNotFound()
  }
  // 未公开的设计文档 §9：newPassword 语义为派生值（mock 不校验，透传存放）；
  // 改密全吊销——删该用户全部假会话（对齐 未公开的设计文档 §4.2）
  entry.password = newPassword
  for (let i = mockSessions.length - 1; i >= 0; i--) {
    if (mockSessions[i].username === username) mockSessions.splice(i, 1)
  }
  return { updated: true }
}

/** 自服务改密（#core-user user/updatePassword，对象=调用方；mock 恒为 admin） */
export function userUpdateSelfPasswordMock(params: any) {
  const newPassword = params?.newPassword
  if (typeof newPassword !== 'string' || !newPassword) {
    throw invalidParams('Invalid params: newPassword is required')
  }
  const entry = mockUsers.get('admin')!
  entry.password = newPassword
  for (let i = mockSessions.length - 1; i >= 0; i--) {
    if (mockSessions[i].username === 'admin') mockSessions.splice(i, 1)
  }
  return { updated: true }
}

/** 未公开的设计文档 §9：password 语义为派生值——mock 不校验（保证改密两步流程可走通），恒 valid */
export function userAuthenticateMock(_params: any) {
  return { valid: true }
}

// ── 会话（token）mock（未公开的设计文档 §9）──
// 两条假会话：一台「本地桌面」、一台「浏览器」（时间用相对 now 的 unix 秒）。

export interface MockSession {
  /** token_hash 前 12 hex */
  sessionId: string
  /** 签发 token（revokeSelf 按 token 匹配吊销） */
  token: string
  device: string
  deviceId: string
  username: string
  createdAt: number
  expiresAt: number
  lastActiveAt: number
}

const nowSec = () => Math.floor(Date.now() / 1000)

export const mockSessions: MockSession[] = [
  {
    sessionId: 'a1b2c3d4e5f6',
    token: 'mock-token-desktop-0001',
    device: '本地桌面',
    deviceId: 'mock-device-0002',
    username: 'admin',
    createdAt: nowSec() - 3600,
    expiresAt: nowSec() + 90 * 86400,
    lastActiveAt: nowSec() - 1800,
  },
  {
    sessionId: 'b2c3d4e5f6a1',
    token: 'mock-token-browser-0001',
    device: '浏览器',
    deviceId: 'mock-device-0001',
    username: 'admin',
    createdAt: nowSec() - 600,
    expiresAt: nowSec() + 90 * 86400,
    lastActiveAt: nowSec() - 60,
  },
]

/** useradmin/sessionList（#core-auth）：管理员查指定用户会话 */
export function userSessionListMock(params: any) {
  const username =
    typeof params?.username === 'string' && params.username ? params.username : 'admin'
  const sessions = mockSessions
    .filter((s) => s.username === username)
    .map(({ sessionId, device, deviceId, createdAt, expiresAt, lastActiveAt }) => ({ sessionId, device, deviceId, createdAt, expiresAt, lastActiveAt }))
  return { sessions }
}

/** user/sessionList（#core-user 自服务，对象=调用方；mock 恒为 admin） */
export function userSessionListSelfMock() {
  const sessions = mockSessions
    .filter((s) => s.username === 'admin')
    .map(({ sessionId, device, deviceId, createdAt, expiresAt, lastActiveAt }) => ({ sessionId, device, deviceId, createdAt, expiresAt, lastActiveAt }))
  return { sessions }
}

/** useradmin/sessionRevoke（#core-auth）：管理员吊销指定用户会话；目标不存在 -32112 */
export function userSessionRevokeMock(params: any) {
  const idx = mockSessions.findIndex(
    (s) => s.sessionId === params?.sessionId && s.username === params?.username,
  )
  if (idx < 0) {
    const err: any = new Error('Session not found')
    err.code = -32112
    throw err
  }
  mockSessions.splice(idx, 1)
  return { revoked: true }
}

/** user/sessionRevoke（#core-user 自服务，对象=调用方；mock 恒为 admin） */
export function userSessionRevokeSelfByIdMock(params: any) {
  const idx = mockSessions.findIndex(
    (s) => s.sessionId === params?.sessionId && s.username === 'admin',
  )
  if (idx < 0) {
    const err: any = new Error('Session not found')
    err.code = -32112
    throw err
  }
  mockSessions.splice(idx, 1)
  return { revoked: true }
}

/** user/sessionRevokeSelf（退出登录）：按 token 吊销自己；无匹配静默成功（logout 容错语义） */
export function userSessionRevokeSelfMock(params: any) {
  const idx = mockSessions.findIndex((s) => s.token === params?.token)
  if (idx >= 0) mockSessions.splice(idx, 1)
  return { revoked: true }
}

/** client/list mock：固定一条 connected 连接，保证面板在线 join 链路可跑 */
export function clientListMock() {
  return [{ id: 'mock-user', state: 'connected', connected_at: 60, type: 'client-ws' }]
}
