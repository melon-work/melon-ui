// 用户管理 API —— 权限体系 PR-2 管理面/信息面分域后的契约：
// - #core-user：身份 + 自服务（操作对象 = 调用方，自服务方法一律不带 username 参数，
//   属主由构造保证——未公开的设计文档 §5.3）
// - #core-auth：管理员域（useradmin/* 编排 + scope/* 档案），实体级自我保护——
//   不在普通用户 scope，管理页调用方须为管理员（§5.4/§5.5）
// - #host：client/list 在线快照（宿主固有，§5.5）
// 旧契约对照：user/create|delete 移除（→ #core-auth useradmin/*）；user/update 收窄为
// 自服务 displayName（他人 displayName/scope → #core-auth）；user/updatePassword 收窄为
// 自服务（管理员重置 → useradmin/resetPassword）；user/session* 收窄为自服务
// （管理员查/吊销他人会话 → #core-auth useradmin/session*）。
import { rpcClient } from './client'

export interface UserInfo {
  username: string
  displayName: string
  /** unix 秒 */
  createdAt: number
  /** scope 档案（权限体系 PR-2 起归 #core-auth；user/list 不携带，管理页经 scope/get join） */
  scope: string[]
}

/** client/list 条目（#host，裸数组元素；decl 字段 name/version/... 平铺合并，此处只取所需） */
export interface ClientEntryInfo {
  /** WS 客户端 = username；stdio=#client-stdio、tcp=#key-xxx */
  id: string
  state: 'connected' | 'disconnecting' | 'error'
  /** 在线时长秒数（elapsed，非时间戳，契约陷阱见 未公开的设计文档 §6） */
  connected_at: number
  type: string // 'client-ws' | 'client-tcp' | 'client-stdio'
}

/** 会话条目（未公开的设计文档 §8；「已登录设备」= 会话 token 列表） */
export interface SessionInfo {
  /** token_hash 前 12 hex */
  sessionId: string
  /** 设备名（authorize 的 name，缺省 = username） */
  device: string
  /** 稳定设备标识（attributes.deviceId；空 = 老客户端未上报） */
  deviceId: string
  /** 登录时间（unix 秒） */
  createdAt: number
  /** 过期时间（unix 秒，created_at + TOKEN_TTL） */
  expiresAt: number
  /** 最近活跃（unix 秒，token 校验成功刷新；存量回退 createdAt） */
  lastActiveAt: number
}

export const userApi = {
  /** 身份清单（#core-user；纯身份化后不含 scope——管理页 scope 列经 scope/get join） */
  list: (): Promise<{ users: Array<Omit<UserInfo, 'scope'>> }> =>
    rpcClient.call('#core-user', 'user/list'),
  /** scope 档案读取（#core-auth scope/get，管理域） */
  getScope: (username: string): Promise<{ username: string; scope: string[] }> =>
    rpcClient.call('#core-auth', 'scope/get', { username }),
  /** 新建用户（#core-auth 编排：建身份 + 写 scope 档案；password 语义为派生值） */
  create: (params: { username: string; password: string; displayName?: string; scope?: string[] }): Promise<UserInfo> =>
    rpcClient.call('#core-auth', 'useradmin/createUser', params),
  /** 管理员的 patch 更新（至少一个字段）：displayName → useradmin/updateDisplayName；
   *  scope → scope/set（档案归 #core-auth，§5.4）。两调用并行，任一失败即抛。 */
  update: async (params: { username: string; displayName?: string; scope?: string[] }): Promise<UserInfo> => {
    const jobs: Promise<any>[] = []
    if (params.displayName !== undefined) {
      jobs.push(rpcClient.call('#core-auth', 'useradmin/updateDisplayName', { username: params.username, displayName: params.displayName }))
    }
    if (params.scope !== undefined) {
      jobs.push(rpcClient.call('#core-auth', 'scope/set', { username: params.username, scope: params.scope }))
    }
    const [identity] = await Promise.all(jobs)
    return { ...(identity ?? {}), username: params.username, scope: params.scope ?? [] }
  },
  /** 删除用户（#core-auth 编排：踢线 + Explicit/Scope 连坐清理 + 删身份/会话） */
  remove: (username: string): Promise<{ deleted: boolean }> =>
    rpcClient.call('#core-auth', 'useradmin/removeUser', { username }),
  /** 管理员重置他人口令（#core-auth；newPassword 语义为派生值——先按目标用户名
   *  prepare 取 salt 派生；重置即吊销其全部会话） */
  resetPassword: (username: string, newPassword: string): Promise<{ updated: boolean }> =>
    rpcClient.call('#core-auth', 'useradmin/resetPassword', { username, newPassword }),
  /** 自服务改密（#core-user；操作对象 = 调用方，不带 username；成功吊销自己全部会话） */
  updatePassword: (newPassword: string): Promise<{ updated: boolean }> =>
    rpcClient.call('#core-user', 'user/updatePassword', { newPassword }),
  /** v2：个人改密旧密码验证（D10）；业务失败不抛 error，返回 {valid} */
  authenticate: (username: string, password: string): Promise<{ valid: boolean; scope?: string[] }> =>
    rpcClient.call('#core-user', 'user/authenticate', { username, password }),
  /** 在线快照（#host；返回裸数组） */
  listClients: (): Promise<ClientEntryInfo[]> =>
    rpcClient.call('#host', 'client/list'),
  /** 已登录设备 = 会话（token）列表。不传 username = 自服务（#core-user，对象=调用方）；
   *  传 username = 管理员查指定用户（#core-auth 编排） */
  sessionList: (username?: string): Promise<{ sessions: SessionInfo[] }> =>
    username === undefined
      ? rpcClient.call('#core-user', 'user/sessionList')
      : rpcClient.call('#core-auth', 'useradmin/sessionList', { username }),
  /** 吊销指定会话（成功后由调用方刷新列表）。管理页用途：管理员吊销指定用户
   *  （#core-auth 编排；含自己——管理面语义统一）；纯自服务"下线这台设备"用
   *  user/sessionRevoke {sessionId}（此处不暴露，需要时再加） */
  sessionRevoke: (username: string, sessionId: string): Promise<{ revoked: boolean }> =>
    rpcClient.call('#core-auth', 'useradmin/sessionRevoke', { username, sessionId }),
}

/** 业务错误码 → 中文（未公开的设计文档 D7；未知码透传 message 原文） */
export function describeUserError(code: number, message: string): string {
  if (code === -32042) return '用户名已存在'
  if (code === -32051) return '用户不存在（可能已被其他客户端删除，请刷新）'
  if (code === -32003) return `服务端内部错误：${message}`
  if (code === -32112) return '会话不存在（可能已被吊销，请刷新）'
  return message
}
