// 连接 profile 与会话 token 的 localStorage 管理（未公开的设计文档 §3 / 未公开的设计文档 §6）。
// 键：melon.profiles / melon.activeProfile / melon.tokens.{profileId}
// （本阶段新增键，与旧键零交集，数据结构无版本迁移）。
//
// 硬约束：
// - 密码与其派生值永不落盘（免输密码一律走服务端 token，D4）——本层根本不接触密码；
// - local profile 的 url 恒 undefined：desktop 桥地址是随机端口，落盘重启即失效，不得落盘。

export interface Profile {
  /** uuid */
  id: string
  /** 展示名（TitleBar 实例徽章） */
  name: string
  type: 'local' | 'remote'
  /** remote: ws(s)://host:port；local: 恒 undefined（自动推导：desktop 桥地址 / web 同源推导） */
  url?: string
}

/** 落盘的会话 token（服务端签发凭据；密码任何形态不落盘） */
export interface StoredToken {
  username: string
  token: string
}

const PROFILES_KEY = 'melon.profiles'
const ACTIVE_KEY = 'melon.activeProfile'
const tokenKey = (profileId: string) => `melon.tokens.${profileId}`

/** uuid v4（crypto.getRandomValues 浏览器/jsdom/node 通用；缺失时退化为 Math.random） */
function genId(): string {
  const b = new Uint8Array(16)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(b)
  } else {
    for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256)
  }
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  let hex = ''
  for (const byte of b) hex += byte.toString(16).padStart(2, '0')
  return hex
}

function loadProfiles(): Profile[] {
  try {
    const raw = localStorage.getItem(PROFILES_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as Profile[]) : []
  } catch {
    return []
  }
}

function persist(profiles: Profile[]): void {
  localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles))
}

/**
 * 首次使用自动播种（惰性，读操作触发）：desktop → [local]；web → [local(当前站点)]。
 * 两种形态落盘数据同构（差异只在 url 的运行期推导来源：desktop 走 preload 注入的桥地址、
 * web 走同源推导——均不落盘），故无需区分形态；remote 由用户在登录页/管理连接 Dialog 添加。
 */
function ensureSeeded(): Profile[] {
  const list = loadProfiles()
  if (list.length > 0) return list
  const local: Profile = { id: genId(), name: '本地', type: 'local' }
  persist([local])
  localStorage.setItem(ACTIVE_KEY, local.id)
  return [local]
}

/** profile 列表（返回浅拷贝，防止调用方直接改写内存结构污染落盘数据） */
export function listProfiles(): Profile[] {
  return ensureSeeded().map((p) => ({ ...p }))
}

/** 新增/更新 profile。local 类型强制去除 url（不得把 desktop 桥地址落盘）；缺 id 时就地生成。 */
export function saveProfile(p: Profile): void {
  const list = ensureSeeded()
  const clean: Profile =
    p.type === 'local'
      ? { id: p.id || genId(), name: p.name, type: 'local' }
      : { ...p, id: p.id || genId() }
  const idx = list.findIndex((x) => x.id === clean.id)
  if (idx >= 0) list[idx] = clean
  else list.push(clean)
  persist(list)
}

/**
 * 删除 profile（纯 CRUD，active 项的删除保护在调用方/UI 层）：
 * 同步清理该 profile 的 token（凭据随 profile 消亡）；若恰为 active 项则回退指向首个
 * 剩余 profile，保证 active id 不悬挂。
 */
export function removeProfile(id: string): void {
  const list = loadProfiles()
  const next = list.filter((p) => p.id !== id)
  if (next.length === list.length) return
  persist(next)
  localStorage.removeItem(tokenKey(id))
  if (localStorage.getItem(ACTIVE_KEY) === id) {
    if (next.length > 0) localStorage.setItem(ACTIVE_KEY, next[0].id)
    else localStorage.removeItem(ACTIVE_KEY)
  }
}

/** 当前激活 profile id（播种后恒有值；存储值无效/缺失时回退首个 profile 并写回） */
export function getActiveId(): string | null {
  const list = ensureSeeded()
  const stored = localStorage.getItem(ACTIVE_KEY)
  if (stored && list.some((p) => p.id === stored)) return stored
  const fallback = list[0]?.id ?? null
  if (fallback) localStorage.setItem(ACTIVE_KEY, fallback)
  return fallback
}

/** 设置激活 profile（reload 由调用方触发，D2 全量状态复位） */
export function setActive(id: string): void {
  const list = ensureSeeded()
  if (!list.some((p) => p.id === id)) {
    throw new Error(`setActive: 未知的 profile id "${id}"`)
  }
  localStorage.setItem(ACTIVE_KEY, id)
}

/** 读取 profile 的落盘 token（无/损坏返回 null） */
export function getToken(profileId: string): StoredToken | null {
  try {
    const raw = localStorage.getItem(tokenKey(profileId))
    if (!raw) return null
    const v = JSON.parse(raw)
    if (typeof v?.username === 'string' && typeof v?.token === 'string') {
      return { username: v.username, token: v.token }
    }
    return null
  } catch {
    return null
  }
}

/** 写入 profile 的 token（「记住我」勾选时由 LoginView 调用） */
export function setToken(profileId: string, value: StoredToken): void {
  localStorage.setItem(tokenKey(profileId), JSON.stringify({ username: value.username, token: value.token }))
}

/** 清除 profile 的 token（登出 / token 失效 -32111 时） */
export function clearToken(profileId: string): void {
  localStorage.removeItem(tokenKey(profileId))
}
