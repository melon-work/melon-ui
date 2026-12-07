import { reactive } from 'vue'
import type { AuthState } from './types'
import type { RequiresDecl } from './plugin'
import {
  FrameDecoder,
  RpcCallError,
  RpcEndpoint,
  SendError,
  encodeFrame,
  type Frame,
  type IncomingRequest,
  type Transport,
} from '@melon-work/rpc'
import { isMockEnabled, mockCall, initMockNotificationBridge } from '@/mock/index'
import { prepareAndDerive } from './passwordKdf'
import { getDeviceId } from './deviceId'
import { getActiveId, clearToken } from './profiles'
import { MELON_VERSION, PROTOCOL_VERSION } from '@/version'

export const authState = reactive<AuthState>({
  isConnected: false,
  isAuthenticated: false,
  isReady: false,
  isConnecting: false,
  lastError: undefined,
})

type MethodHandler = (params: any) => any | Promise<any>

/** D3：同源 /ws 候选推导（melon-http /ws 反代的同源路径；file:// 无 host 时不可用） */
function sameOriginWsUrl(): string | null {
  if (typeof location === 'undefined' || !location.host) return null
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`
}

/**
 * D3：WS 地址候选链（优先级序）：
 * 1. `window.melon.wsUrl`（desktop 桥注入——file:// 无同源概念，注入是唯一通道）
 * 2. `VITE_WS_URL` 构建参数（dev / 自定义构建）
 * 3. 同源 `/ws`（全部 web 形态：直连由 melon-http 反代命中，nginx 由反代配置命中）
 *
 * `:9001` 硬编码候选已移除（开发形态无旧部署兼容负担，候选链止于同源 /ws）。
 */
export function resolveWsCandidates(): string[] {
  const list: string[] = []
  if (typeof window !== 'undefined') {
    // @ts-ignore - Electron preload 通过 contextBridge 注入
    const injected = (window as any).melon?.wsUrl
    if (injected) list.push(injected)
  }
  const vite = import.meta.env.VITE_WS_URL
  if (vite) list.push(vite)
  const origin = sameOriginWsUrl()
  if (origin) list.push(origin)
  return list
}

/**
 * web IDE 客户端的真实依赖声明（未公开的设计文档 §4.6 声明对账）。
 *
 * requires 只进对账、永不授权（服务端不物化客户端自报——远端自授会架空 scope）；
 * 管理员据登录时的缺口对账（服务端 warn 日志）配置 scope/set。
 * methods 不逐一枚举（审计字段，插件 manifest 侧才有维护价值）；
 * #host 管理面方法不在此声明（永不进普通用户 scope，声明了只会制造常驻缺口噪音）。
 */
export const WEB_CLIENT_REQUIRES: RequiresDecl[] = [
  { target: '#core-info', description: '信息面门面：health/ping · entity/list · plugin/list*（§5.2）' },
  { target: '#core-user', description: '身份自服务：改密 / 会话列表 / 吊销己端会话' },
  { target: '#core-config', description: '设置系统：shared/private 配置读写' },
  { target: '#core-fs', description: '文件树 / 文件读写 / 目录监听' },
  { target: '#core-workspace', description: '工作区加载 / 切换 / 项目通知订阅' },
  { target: '#core-lsp', description: '语言服务：补全 / 跳转 / 诊断 / 结构' },
  { target: '#core-git', description: 'Git 面板：status / diff / branch / commit' },
  { target: '#core-task', description: '任务系统：任务目录 / 运行 / DAG 编排' },
  { target: '#core-search', description: '全局搜索（文件名 / 内容）' },
  { target: '#core-terminal', description: '终端面板（PTY 创建 / 读写）' },
  { target: '#core-test', description: '测试面板：用例发现 / 运行 / 跳转' },
  { target: '#core-flow', description: 'flow 面板：流程列表 / 运行 / 事件订阅' },
  { target: '#plugin-ai-claude', description: 'AI 助手（外部插件，未安装/未授权时该功能不可用）' },
  { target: '#water-agent', description: 'water AI harness（外部插件，未安装/未授权时该功能不可用）' },
]

class JsonRpcClient {
  private ws: WebSocket | null = null
  /**
   * 调用核心是 @melon-work/rpc（规范《协议适配规范》）：挂起表、raw → id 关联、Response 校验、
   * 入站分诊都在 RpcEndpoint 里。本类只保留连接层策略——候选地址链、握手超时、重连退避、
   * 凭据缓存、应用层心跳（规范 §4 的 E 行）。出站帧经 WebSocketTransport 写到当前 socket，
   * 入站字节经 FrameDecoder 分帧后交给 endpoint.onFrame。
   */
  private readonly transport = new WebSocketTransport(() => this.ws)
  private readonly endpoint = new RpcEndpoint(this.transport)
  private decoder = new FrameDecoder()
  private localHandlers = new Map<string, MethodHandler>()
  private notificationHandlers = new Map<string, ((params: any, headers: Record<string, string>) => void)[]>()
  private url: string
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private idCounter = 0
  /**
   * 被顶替（close 4001）标志：击落在途调用时把 closed 映射成「该账号已在其它设备登录」；
   * 下次 connect() 复位。
   */
  private replacedByOtherDevice = false
  private localTarget: string = ''
  /**
   * 桌面 skipAuth 桥模式标志（registerLocal 置位，disconnect/setUrl 清零）：
   * 该模式下无 token 凭据（savedAuth 恒 null），断线重连的认证恢复不走
   * re-authorize，而是重放本地注册（见 onopen 分支）。
   */
  private localBridge = false
  /** 当前连接身份（routingId；WS 下 = 登录用户名），未注册时为 '' */
  public get target(): string {
    return this.localTarget
  }
  /** authorize 成功响应 services.http 保存的 HTTP 服务基址（hosted 插件视图托管用） */
  public httpBaseUrl: string = ''
  /**
   * 断线重连凭据（未公开的设计文档 §4）：登录成功即内存缓存 token 供重连 re-authorize；
   * 「记住我」勾选才写 localStorage（profiles.ts），密码任何形态不缓存、不落盘。
   */
  private savedAuth: { user: string; token: string } | null = null
  /**
   * salt 缓存（username → salt，client/prepare 结果）：同一实例重复密码登录免一次
   * prepare 往返（改密两步提交同 username 复用）。键不含 profile——client 单连接单目标，
   * 切目标（setUrl）与 authorize 失败（-32003）时整体清空，效果等价 (profile, username)。
   */
  private saltCache = new Map<string, string>()
  /** re-authorize 进行中的 promise，call() 在未授权时等待它完成后再发请求 */
  private authPromise: Promise<void> | null = null
  private disconnecting = false
  private reconnectDelay = 1000
  private readonly maxReconnectDelay = 30000
  /** 连续重连失败计数（connect onopen 成功时清零） */
  private reconnectAttempts = 0
  /** 重连失败上限：达到后放弃并回未认证态落登录页（桌面 skipAuth 桥除外，保持无限重试） */
  private readonly maxReconnectAttempts = 6
  /** 已放弃重连标志：抑制后续迟到 onclose 再次调度重连；下次 connect() 时复位 */
  private reconnectGaveUp = false
  /**
   * D3：显式目标模式（构造入参 / connect(url) / setUrl 设置）。显式目标不进候选链——
   * 登录页地址输入与 remote profile 是用户指定的单一目标，静默回退到别处比失败更糟。
   */
  private explicitUrl: boolean
  /** D3：本会话握手成功的候选（sticky），重连时最先尝试 */
  private stickyWsUrl: string | null = null
  /**
   * D3：连续重连失败达此阈值且存在 sticky 时，清 sticky、复位计数与退避、重跑完整
   * 候选链（部署中途切换等场景自愈）。须 < maxReconnectAttempts，保证先于 giveUp。
   */
  private readonly stickyHealThreshold = 3
  /** 应用层心跳定时器（health/ping → #core-info 信息面门面，权限体系 §5.2），authorize 成功后启动 */
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  /** 10s 心跳 tick：空闲期发一拍 health/ping 制造流量（保活对端 idle watchdog +
   * 半开检测）。有业务流量时本 tick 不发——大帧字节流本身是连接活性证明 */
  private readonly heartbeatInterval = 10000
  /** 30s 入站空闲判死阈值：任何入站帧（业务响应/通知/pong 皆算）都会刷新 lastReadAt，
   * 仅真死链触发（覆盖丢 2 拍探测）。对齐 Rust 两侧 idle watchdog 语义
   * （melon-client 60s / melon-server 25s）。2026-11-18 由"单次 ping 8s 必须回包"
   * 改造：旧判据与业务流量解耦，恢复风暴期 ping 响应排队超窗必误杀活连接
   * （实测：8h 闲置后首波 reloadLanguages×12 + water 全量恢复即被误杀） */
  private readonly heartbeatIdleMs = 30_000
  /** 判死双确认窗口：tick 超龄时先发一拍探活 ping，窗口内任何入站帧即证明链路
   * 活着（onmessage 不受定时器节流影响）并刷新 lastReadAt，窗口内仍零入站才判死。
   * 防后台节流误杀：页面/窗口后台化后 setInterval 被 Chromium 冻结（桌面端未关
   * backgroundThrottling、浏览器后台标签页均如此），恢复时首个 tick 的 idleMs 常
   * 态性超龄，但链路多为健康——直接判死即误杀（2026-11-18 桌面端实测：后台静默
   * 34.8s 被判死，2s 后重连成功，一天两起） */
  private readonly heartbeatProbeMs = 5_000
  /** 探活确认进行中：窗口内跳过后续 tick 的判死与保活（防重入） */
  private heartbeatProbing = false
  /** 探活确认定时器：断开/重连时随心跳一并清理 */
  private probeTimer: ReturnType<typeof setTimeout> | null = null
  /** 最近一次收到任何入站数据的时刻（onmessage 帧级打点，idle watchdog 判死依据） */
  private lastReadAt = 0
  /** 连接建立（WS 握手）超时定时器：onopen 时清除 */
  private connectTimer: ReturnType<typeof setTimeout> | null = null
  private readonly connectTimeoutMs = 5000
  /**
   * 桌面壳证书确认弹窗挂起期间的握手超时上限（人工确认量级）：wss 首连 TOFU 时
   * 主进程弹指纹确认框，用户核对耗时远超 5s，见 handleDesktopCertEvent。
   */
  private readonly certDialogTimeoutMs = 300_000
  /** connectOnce 的 reject（握手超时判负回调用；见 armConnectTimer） */
  private connectReject: ((reason: Error) => void) | null = null

  constructor(url?: string) {
    // D3：无显式 url 时取候选链首位（链式回退在 connect() 内进行）；无任何候选
    // （非浏览器环境且未配 VITE_WS_URL）时保底 127.0.0.1:9001（单测/脚本场景）。
    this.explicitUrl = url !== undefined
    this.url = url ?? resolveWsCandidates()[0] ?? 'ws://127.0.0.1:9001'
    // @ts-ignore
    if (typeof window !== 'undefined') {
      // @ts-ignore
      window.__melonRpcUrl = this.url
      // @ts-ignore
      window.__melonMockEnabled = isMockEnabled()
    }
  }

  /** D3：本次连接尝试序列——显式目标单候选；否则 sticky 优先 + 全候选链去重拼接 */
  private buildAttemptChain(): string[] {
    if (this.explicitUrl) return [this.url]
    const base = resolveWsCandidates()
    if (!this.stickyWsUrl) return base
    return [this.stickyWsUrl, ...base.filter((c) => c !== this.stickyWsUrl)]
  }

  /**
   * 重置为默认目标推导（清显式目标标记与 sticky，url 回候选链首位）。
   * 单例跨用例/跨场景复用时的目标复位通道（测试 beforeEach；运行期切换实例
   * 走 disconnect → setUrl → reload，不经此方法）。
   */
  resetTarget(): void {
    this.explicitUrl = false
    this.stickyWsUrl = null
    const first = resolveWsCandidates()[0]
    if (first) this.url = first
    if (typeof window !== 'undefined') {
      // @ts-ignore
      window.__melonRpcUrl = this.url
    }
  }

  // ── 连接管理 ──

  /**
   * 建立连接。url 为**一次性目标覆盖**（登录页地址输入用，§4）：仅未认证状态允许——
   * 守卫：已认证时拒绝带 url 的 connect（换实例须走切换流程 setActive + reload，
   * D2 全量状态复位，运行期原地热切不开放）。
   */
  async connect(url?: string): Promise<void> {
    if (url !== undefined) {
      if (authState.isAuthenticated) {
        throw new Error('已认证连接不允许更换目标实例，请走切换流程（setActive + reload）')
      }
      if (url !== this.url) {
        // 未认证状态无业务状态可脏：关旧连接（幂等，无连接时仅复位状态）后换目标
        this.disconnect()
        this.setUrl(url)
      }
    }
    if (this.ws?.readyState === WebSocket.OPEN) {
      return Promise.resolve()
    }
    if (authState.isConnecting) {
      return Promise.reject(new Error('Already connecting'))
    }

    // Mock 模式下模拟连接成功，不创建真实 WebSocket
    if (isMockEnabled()) {
      authState.isConnected = true
      authState.isReady = true
      authState.isConnecting = false
      console.log('[WS] Mock mode: simulated connection')
      // 初始化 Mock 通知桥接（terminal/onData、task/onOutput、task/onStatusChanged）。
      // rpcClient 在此处已构造完成（export const rpcClient 在文件末尾），桥接订阅可安全绑定。
      initMockNotificationBridge()
      return Promise.resolve()
    }

    authState.lastError = undefined
    // 新连接开始：清除上次显式 disconnect() 遗留的关闭标志。该标志是瞬态语义
    // （仅作用于"正在关闭的那条 socket"），陈旧 socket 的迟到 onclose 由 stale 守卫
    // 拦截，若不复位会误判本连接的服务端断线为主动断开、抑制自动重连。
    this.disconnecting = false
    // 复位放弃标志：允许本轮连接失败后重新进入自动重连流程
    this.reconnectGaveUp = false
    this.replacedByOtherDevice = false

    // D3 候选链：握手失败（未收到 101）即回退下一候选（console.warn 暴露回退，
    // 避免长期工作在错误候选上）；链耗尽显式失败，无隐式兜底。显式目标为单候选。
    authState.isConnecting = true
    const chain = this.buildAttemptChain()
    let lastErr: unknown = new Error('无可用的 WS 候选地址')
    try {
      for (let i = 0; i < chain.length; i++) {
        const candidate = chain[i]
        this.url = candidate
        if (typeof window !== 'undefined') {
          // @ts-ignore
          window.__melonRpcUrl = candidate
        }
        try {
          await this.connectOnce(candidate)
          if (!this.explicitUrl) this.stickyWsUrl = candidate
          return
        } catch (err) {
          lastErr = err
          if (i < chain.length - 1) {
            console.warn(
              `[WS] 候选 ${candidate} 握手失败（${err instanceof Error ? err.message : err}），回退下一候选`,
            )
          }
        }
      }
    } finally {
      // 成功路径 onopen 已置 false；此处兜底失败/链耗尽路径
      authState.isConnecting = false
    }
    throw lastErr
  }

  /**
   * 单候选连接尝试（D3 前 connect() 的主体原样迁移）。握手超时（5s）/ onerror /
   * onclose-before-open 均以 reject 结束，由外层候选链决定回退还是显式失败。
   */
  private connectOnce(candidate: string): Promise<void> {
    // 每次尝试重新置位（上一候选的 onerror/超时路径会清掉；链式回退不应留下守卫空窗）
    authState.isConnecting = true
    return new Promise((resolve, reject) => {
      try {
        // 新连接是全新的字节流：上一条连接若断在半帧处，残留的缓冲不得拼到新数据前面
        this.decoder = new FrameDecoder()
        this.ws = new WebSocket(candidate)
        // 身份守卫：登出(X)关闭旧 socket 后，其关闭握手可能因服务端向僵尸端点写通知
        // 失败而被 RST，onclose 迟到到达时 this.ws 可能已是新登录的健康连接。
        // 陈旧 socket 的 onclose 若不加守卫，会抹掉 this.ws、置断连状态并 reject
        // 当前连接的全部 pending 请求（实测换账号登录后 workspace/load 被
        // "Connection closed" 击落且不再重连，页面瘫痪）。
        const sock = this.ws

        // 连接超时守卫（对端黑洞）：TCP 接受但永不完成 WS 握手（幽灵监听/中间盒丢包）
        // 时 onerror/onclose 都不触发，socket 永远停在 CONNECTING。不主动判负会让
        // 自动重连卡死在本轮：既不计失败也不重试，giveUp 永不触发，页面永远
        // "正在重连…"。超时按失败处理：reject → 计入重连退避，达上限后 giveUp 落登录页。
        this.connectReject = reject
        this.armConnectTimer(sock, this.connectTimeoutMs)

        this.ws.onopen = () => {
          if (this.ws !== sock) {
            // 陈旧 socket（曾被连接超时判负中止）迟到的握手完成：不得消费——
            // 否则会复位重连计数、误置 isConnected，并以 this.ws（新连接）发出
            // 属于旧连接的 re-authorize。直接丢弃并尝试关闭。
            console.log('[WS] stale socket opened, closing it')
            try {
              sock.close()
            } catch {
              /* 忽略关闭异常 */
            }
            return
          }
          this.clearConnectTimer()
          console.log('[WS] connected')
          this.reconnectDelay = 1000
          this.reconnectAttempts = 0
          authState.isConnected = true
          authState.isConnecting = false
          // 重连场景：若有 token 缓存，自动 re-authorize（后端每连接必先握手）。
          // 重连凭据为 token（§4.3，非密码）——re-authorize 成功后 doAuthorize 内部置
          // isReady=true → App.vue watch 触发工作区重载（若有）；首次连接（未登录）无
          // 凭据，isReady 保持 false，等用户 login 触发；token 失效（-32111）落登录页。
          if (this.localBridge) {
            // 桌面 skipAuth 桥断线重连：registerLocal 从不发 authorize，无 token 凭据
            // 可 re-authorize——重放本地注册直接恢复认证态。否则落入下方「已认证无
            // 凭据」最后防线被踢到登录页（隔夜睡眠唤醒实测：loopback 桥健在、重连
            // 一次成功，却因此分支落登录页，且登录页账号体系对 stdio 通道无效，
            // 用户无法自救——只能靠 profile chip 触发 reload 恢复）。
            void this.registerLocal(this.localTarget || '本地')
          } else if (this.savedAuth) {
            const auth = this.savedAuth
            this.authPromise = (async () => {
              try {
                await this.loginWithToken(auth.user, auth.token)
              } catch (e: any) {
                console.error('[WS] re-authorize failed:', e)
                authState.lastError = e?.code === -32111 ? '登录已过期，请重新登录' : '重新认证失败'
                // 回未认证态（落登录页由 UI 消费状态实现）；内存 token 弃置
                authState.isAuthenticated = false
                this.savedAuth = null
              } finally {
                this.authPromise = null
              }
            })()
          } else if (authState.isAuthenticated) {
            // 已认证态却无重连凭据（历史 token 契约缺口的现场等）：无凭据可发
            // authorize，连接裸奔等 30s 必被服务端 auth timeout 踢出，随后陷入
            // 「连上→被踢→弹断连→重连」死循环——落登录页让用户重新登录，
            // 比无限弹窗体面（savedAuth 保留分支已修复，此为最后防线）
            console.warn('[WS] authenticated but no saved credentials, falling back to login')
            authState.isAuthenticated = false
            authState.lastError = '登录状态已失效，请重新登录'
          }
          resolve()
        }

        this.ws.onmessage = (event) => {
          if (this.ws !== sock) return // 陈旧 socket 的数据不得混入当前缓冲区
          // 入站帧级活跃打点：任何数据（业务响应/通知/pong 皆算）都是连接活性
          // 证明，刷新 idle watchdog 的判死基准——大流量期间永不误杀
          this.lastReadAt = Date.now()
          const handleData = (data: ArrayBuffer) => {
            let frames: Frame[]
            try {
              frames = this.decoder.push(new Uint8Array(data))
            } catch (e: any) {
              // 帧头损坏（缺 Content-Length、超限、Mode 取值非法）：丢弃已缓冲的字节，
              // 从后续数据重新同步，连接本身不动
              console.warn('[WS] frame decode error:', e?.message ?? e)
              this.decoder.reset()
              return
            }
            void this.consumeFrames(frames)
          }

          if (event.data instanceof ArrayBuffer) {
            handleData(event.data)
          } else if (event.data instanceof Blob) {
            const reader = new FileReader()
            reader.onload = () => {
              handleData(reader.result as ArrayBuffer)
            }
            reader.readAsArrayBuffer(event.data)
          } else if (typeof event.data === 'string') {
            handleData(new TextEncoder().encode(event.data).buffer)
          } else {
            console.warn('[WS] received unknown data type, ignoring')
          }
        }

        this.ws.onclose = (event: CloseEvent) => {
          if (this.ws !== sock) {
            // 陈旧 socket 的迟到关闭（登出后服务端 RST 等）：不影响当前连接
            console.log('[WS] stale socket closed, ignoring')
            return
          }
          // 清当前连接的握手超时定时器（须在 stale 守卫之后：陈旧 socket 的
          // onclose/onerror 不得清掉新连接正在计时的 connectTimer——实测登录页
          // 换目标到黑洞端口时，旧 socket 的迟到 onclose 吞掉新连接超时定时器，
          // 页面永久卡在"正在连接..."）
          this.clearConnectTimer()
          // 被顶替（D9，close code 4001 Replaced）：不自动重连、置「该账号已在其它设备
          // 登录」、回未认证态（落登录页由 UI 消费状态实现）；**不清 localStorage token**
          // （主动刷新回来 = 用户主动顶替对方，预期行为）。内存 savedAuth 一并弃置，
          // 防任何后续 connect 用旧 token 顶回去（两设备互踢风暴）。
          if (event?.code === 4001) {
            console.log('[WS] replaced by another device (close 4001), stop reconnecting')
            if (this.reconnectTimer) {
              clearTimeout(this.reconnectTimer)
              this.reconnectTimer = null
            }
            this.stopHeartbeat()
            this.ws = null
            authState.isConnected = false
            authState.isAuthenticated = false
            authState.isReady = false
            authState.isConnecting = false
            authState.lastError = '该账号已在其它设备登录'
            this.replacedByOtherDevice = true
            this.endpoint.onDisconnected()
            this.authPromise = null
            this.savedAuth = null
            this.disconnecting = false
            return
          }
          console.log('[WS] disconnected')
          this.handleConnectionLost()
        }

        this.ws.onerror = (err) => {
          if (this.ws !== sock) return // 陈旧 socket 的错误不影响当前连接
          this.clearConnectTimer()
          console.error('[WS] error', err)
          authState.isConnecting = false
          authState.lastError = '连接失败'
          reject(err)
        }
      } catch (err) {
        authState.isConnecting = false
        reject(err)
      }
    })
  }

  /**
   * 装/重装握手超时定时器（超时语义见 connectOnce 内注释）。独立成方法是为支持
   * handleDesktopCertEvent 在证书确认弹窗挂起期间**换装长超时**（重入时先清旧定时器）。
   */
  private armConnectTimer(sock: WebSocket, timeoutMs: number): void {
    if (this.connectTimer) clearTimeout(this.connectTimer)
    this.connectTimer = setTimeout(() => {
      this.connectTimer = null
      if (this.ws !== sock || sock.readyState === WebSocket.OPEN) return
      console.warn('[WS] connect timeout, aborting')
      this.ws = null // 置空后僵尸 socket 迟到的 onclose/onerror 被 stale 守卫忽略
      try {
        sock.close()
      } catch {
        /* 忽略关闭异常 */
      }
      authState.isConnecting = false
      authState.lastError = '连接超时'
      const reject = this.connectReject
      this.connectReject = null
      reject?.(new Error('连接超时'))
    }, timeoutMs)
  }

  /** 清握手超时定时器与配套 reject（onopen/onclose/onerror/disconnect 各清理点共用） */
  private clearConnectTimer(): void {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer)
      this.connectTimer = null
    }
    this.connectReject = null
  }

  /**
   * 桌面壳证书确认事件入口（useBoot 经 preload cert.onEvent 接线转发；浏览器形态无人调用）。
   *
   * dialog=该主机 wss 握手正挂在主进程的证书确认弹窗上（首连/指纹变更 TOFU）：
   * 用户人工核对指纹的耗时远超 5s 握手超时——不放宽的话渲染层先判超时销毁 socket，
   * 用户点「信任」后主进程 callback(0) 恢复的是一条已无人消费的僵尸握手，页面停在
   * 「无法连接」，须重启应用才能连上（信任其实已持久化）。放宽到人工确认量级后，
   * 信任放行的是**同一条挂起握手**，onopen 正常到达（"信任后唤醒挂起连接"语义对齐
   * cloud-tunnel 未公开的设计文档 §11）。trusted/rejected 由连接自身结果表达，此处无需处理。
   */
  handleDesktopCertEvent(ev: { type: 'dialog' | 'trusted' | 'rejected'; host: string }): void {
    if (ev.type !== 'dialog') return
    if (!this.connectTimer || !this.ws || this.ws.readyState !== WebSocket.CONNECTING) return
    let hostname = ''
    try {
      hostname = new URL(this.url).hostname
    } catch {
      return
    }
    if (hostname !== ev.host) return
    this.armConnectTimer(this.ws, this.certDialogTimeoutMs)
  }

  disconnect() {
    this.disconnecting = true
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.clearConnectTimer()
    this.stopHeartbeat()
    // 显式断开 = 主动登出（logout() / web 模式标题栏 X -> api.close -> 此处）：
    // 必须清除内存凭据 savedAuth。否则下次 connect 的 onopen 会用**旧 token**自动
    // re-authorize，与新登录账号的 authorize 在同一连接上竞争，陷入
    // "连上→以旧账号注册→被断开→1s 重连"死循环（换账号登录实测复现）。
    // 自动重连路径不经 disconnect()，其凭据保留语义不受影响。
    this.savedAuth = null
    this.authPromise = null
    this.localBridge = false
    // 在途调用一律收敛为 Connection closed（规范 LI-1，与 mobile 一致）。此前这里不收敛：
    // 旧 socket 的 onclose 走陈旧守卫，登出后在途的 promise 会一直挂着，直到下一次断连
    this.endpoint.onDisconnected()
    this.ws?.close()
    this.ws = null
    authState.isConnected = false
    authState.isAuthenticated = false
    authState.isReady = false
    authState.isConnecting = false
  }

  /**
   * 运行期切换连接目标（§4，切换流程用）：disconnect → setUrl →（reload 后新实例生效）。
   * 须在断开状态下调用；同时清空 salt 缓存（salt 绑定实例，实例隔离）。
   */
  setUrl(url: string): void {
    if (this.ws || authState.isConnected || authState.isConnecting) {
      throw new Error('setUrl 须在断开连接后调用（切换流程：disconnect → setUrl → reload）')
    }
    this.url = url
    // D3：显式设置的目标不进候选链（用户指定单一实例）
    this.explicitUrl = true
    this.saltCache.clear()
    // 显式目标 = 离开本地桥模式（desktop 切 remote 时桥注入仍在但必须走真实认证）
    this.localBridge = false
    if (typeof window !== 'undefined') {
      // @ts-ignore
      window.__melonRpcUrl = url
    }
  }

  /** salt 缓存读取（prepareAndDerive 用；实例内同 username 免重复 prepare） */
  getCachedSalt(username: string): string | undefined {
    return this.saltCache.get(username)
  }

  /** salt 缓存写入（prepareAndDerive 收到 client/prepare 响应后回填） */
  cacheSalt(username: string, salt: string): void {
    this.saltCache.set(username, salt)
  }

  /** 清空 salt 缓存：调用方切 profile 时可显式调用；setUrl 与 authorize 失败（-32003）内部已清 */
  clearSaltCache(): void {
    this.saltCache.clear()
  }

  /**
   * 登出（身份级，§4）：user/sessionRevokeSelf {token} 吊销当前会话 → disconnect() →
   * 清内存 savedAuth 与当前 profile 的 localStorage token。吊销失败不阻塞本地登出
   * （本地凭据照清，服务端 token 由过期兜底）。
   * 切换实例（连接级）不走本方法——那是 setActive + reload，token 保留（§7）。
   */
  async logout(): Promise<void> {
    const auth = this.savedAuth
    if (auth?.token) {
      try {
        await this.call('#core-user', 'user/sessionRevokeSelf', { token: auth.token })
      } catch (e) {
        console.warn('[WS] sessionRevokeSelf failed, continue local logout:', e)
      }
    }
    this.disconnect()
    const activeId = getActiveId()
    if (activeId) clearToken(activeId)
  }

  // ── 登录/注册（注册名 = 用户名）──

  /**
   * 桌面 stdio 桥接注册（skipAuth 路径）：后端 #client-stdio 已直接注册，无鉴权，
   * 不发 authorize 请求。useBoot desktop 分支用；对应旧 register('本地','') 的语义。
   */
  async registerLocal(displayName: string = '本地'): Promise<any> {
    if (typeof window === 'undefined' || !(window as any).melon?.skipAuth) {
      throw new Error('registerLocal 仅适用于桌面 skipAuth 桥接模式')
    }
    // title 徽章显示中性标识「本地」而非误导性的 admin
    this.localTarget = displayName
    // 标记桥模式：断线重连时走本地注册重放而非 token re-authorize（见 onopen 分支）
    this.localBridge = true
    // skipAuth 不走 client/authorize（services.http 的唯一下发通道），
    // HTTP 托管基址由桌面壳主进程探测后经 preload 注入（file:// 下 hosted 视图 URL 拼装依赖）
    this.httpBaseUrl = (window as any).melon?.httpBase || ''
    authState.isAuthenticated = true
    authState.isReady = true
    this.startHeartbeat()
    console.log('[WS] desktop bridge: skip authorize, authenticated as', this.localTarget)
    return { routingId: this.localTarget }
  }

  /**
   * 密码登录：client/prepare 取实例 salt → 前端 PBKDF2 派生（prepareAndDerive）→
   * authorize {secret}。明文密码不出本调用栈（线上/内存缓存/落盘均只有派生值与 token）。
   */
  async loginWithPassword(username: string, password: string): Promise<any> {
    const secret = await prepareAndDerive(username, password)
    return this.doAuthorize({ username, secret, ...this.authorizeExtras(username) })
  }

  /** token 登录（远程 profile 静默登录 / 断线重连 re-authorize）：authorize {token}。 */
  async loginWithToken(username: string, token: string): Promise<any> {
    return this.doAuthorize({ username, token, ...this.authorizeExtras(username) })
  }

  /** authorize 除凭据外的既有自我声明字段（8c 终态形态，name 保留） */
  private authorizeExtras(username: string) {
    // requires 为 RequiresDecl（target 主键，§4.3）；§4.6 声明对账：服务端不物化，
    // 只与 scope 物化结果算差集出缺口 warn 日志（知识来自客户端，权力在管理员）
    const requires = WEB_CLIENT_REQUIRES
    return {
      name: username,
      // 构建时注入的版本号（scripts/version.mjs，未公开的设计文档 §6.1），authorize 上报
      version: MELON_VERSION,
      // 协议版本随握手交换（§5.2）：服务端只记日志，不裁决
      protocolVersion: PROTOCOL_VERSION,
      category: ['user'],
      // deviceId：稳定设备标识（cookie），服务端同设备会话顶替键
      attributes: { deviceId: getDeviceId() },
      provides: { requests: [], notifications: [] },
      requires,
    }
  }

  /** authorize 共用实现：mock 透传（§9）/ 真实握手帧 + 成功响应消费（token → savedAuth）。 */
  private async doAuthorize(params: any): Promise<any> {
    try {
      // mock 分支：透传 secret/token 任一形态（形态校验与假 token 签发在 mock 侧，§9）
      if (isMockEnabled()) {
        const result = await mockCall('client/authorize', params)
        this.consumeAuthorizeResult(params.username, result)
        return result
      }

      if (!authState.isConnected) {
        throw new Error('WebSocket not connected')
      }

      // authorize 在握手阶段由连接层直接消费、不经 Router，Target 不被校验，填 '#host' 仅为满足必填签名
      const result = await this.call('#host', 'client/authorize', params)
      // token 重连形态下 params.token 即本次所凭——响应未重签时作为兜底传入，
      // 防「已认证但无重连凭据」状态（见 consumeAuthorizeResult）
      const fallbackToken =
        typeof params?.token === 'string' && params.token ? params.token : undefined
      this.consumeAuthorizeResult(params.username, result, fallbackToken)
      return result
    } catch (err: any) {
      // -32003（派生值校验失败）：可能是 instance_secret 重置后旧 salt 失效，
      // 清缓存强制下次登录重新 prepare（mock 与真实路径一致）
      if (err?.code === -32003) {
        this.saltCache.clear()
      }
      // -32111（token 失效）：弃置内存凭据；localStorage token 由调用方决定清理（未公开的设计文档 §5）
      if (err?.code === -32111) {
        this.savedAuth = null
      }
      throw err
    }
  }

  /**
   * authorize 成功响应消费：routingId / services.http / token → savedAuth（内存，断线重连用）。
   * `fallbackToken`（2026-10-20）：token 重连形态下后端响应可能不重签 token（旧契约无该字段），
   * 此时复用本次所凭 token——否则 savedAuth 被清空成「已认证但无重连凭据」状态，一旦断连
   * 重连 onopen 无凭据可发 authorize，连接裸奔 30s 被服务端 auth timeout 踢出，
   * 陷入「连上→被踢→弹断连」死循环（线上 2026-10-20 事故根因）。
   */
  private consumeAuthorizeResult(username: string, result: any, fallbackToken?: string): void {
    this.localTarget = result?.routingId || username
    // 保存后端暴露的 HTTP 服务基址（hosted 插件视图托管用，无则为空串）。
    // D6：真实形态不再消费 services.http——listen_addr 的 bind/通告双重身份在反代
    // 形态下结构性失效，hosted 视图走同源相对路径（httpBaseUrl 空串拼接天然退化）；
    // mock 分支保留（mock://hosted 标记由 mock 体系自有消费）。
    this.httpBaseUrl = isMockEnabled() ? (result?.services?.http ?? '') : ''
    // 响应携带 token 时缓存为重连凭据；是否落盘（「记住我」）由调用方决定——
    // 返回值携带 token，LoginView 决定 setToken 与否
    if (typeof result?.token === 'string' && result.token) {
      this.savedAuth = { user: username, token: result.token }
    } else if (fallbackToken) {
      // 响应未重签：token 重连凭据续用（与后端 2026-10-20 起回带原 token 的修正双保险）
      this.savedAuth = { user: username, token: fallbackToken }
    } else {
      this.savedAuth = null
    }
    console.log(`[WS] authorized as target: ${this.localTarget}`)
    authState.isAuthenticated = true
    authState.isReady = true
    this.startHeartbeat()
  }

  // ── 客户端能力：调用后端 ──

  async call(target: string, method: string, params?: any): Promise<any> {
    if (isMockEnabled()) {
      // Mock 仅按 method 分发，不看 target
      return mockCall(method, params)
    }
    const wait = this.reauthorizeWait(method)
    if (wait) await wait

    const id = this.nextCallId()
    const raw = rawOf(id)
    const pending = this.endpoint.callWith({ target, method, params, id, raw })
    try {
      return (await pending.promise).result as any
    } catch (e) {
      throw toClientError(e, id, this.replacedByOtherDevice)
    }
  }

  /**
   * 重连 re-authorize 期间（isReady=false 且 authPromise 进行中），非握手请求
   * （authorize/prepare 均为连接层拦截的握手帧）要等 re-authorize 完成后再发，
   * 避免触发后端 -32040 + 断连死循环。
   *
   * 返回要等的 promise，没有要等的就返回 null：调用方只在非 null 时 await。请求帧必须在
   * call() 返回之前同步发出——无条件 await 会让帧晚一拍（握手流程与既有用例都依赖这一时序）。
   */
  private reauthorizeWait(method: string): Promise<void> | null {
    if (!authState.isReady && method !== 'client/authorize' && method !== 'client/prepare' && this.authPromise) {
      return this.authPromise.catch(() => {
        // re-authorize 失败：请求发不出去时会以「未连接」收敛
      })
    }
    return null
  }

  /** JSON-RPC id：字符串；连接重建后也不复位、不复用（A5）。raw 由它导出，见 rawOf */
  private nextCallId(): string {
    return String(++this.idCounter)
  }

  /**
   * 携带帧尾裸数据的请求（未公开的设计文档 §4 Binary-Length 帧）：
   * 请求帧附 binary（如分块上传字节），响应交付 `{ result, binary }`
   *（如 readChunk 的文件字节；无裸数据响应 binary 为 undefined）。
   * 空/缺省 binary 等价普通 call。
   */
  async callBinary(
    target: string,
    method: string,
    params: any,
    binary?: Uint8Array,
  ): Promise<{ result: any; binary?: Uint8Array }> {
    if (isMockEnabled()) {
      // Mock 层无二进制帧通道：按 method 分发，binary 恒 undefined
      //（readChunk 的 mock 消费者以 result 内容为准；接入 UI 时按需补 mock）
      return { result: await mockCall(method, params), binary: undefined }
    }

    const wait = this.reauthorizeWait(method)
    if (wait) await wait

    const id = this.nextCallId()
    const raw = rawOf(id)
    const pending = this.endpoint.callWith({ target, method, params, id, raw, binary })
    try {
      // CallOutput 即 { result, binary }：响应没有裸数据时 binary 为 undefined
      return await pending.promise
    } catch (e) {
      throw toClientError(e, id, this.replacedByOtherDevice)
    }
  }

  // ── 服务端能力：接收后端调用 ──

  registerMethod(componentId: string, methodName: string, handler: MethodHandler): () => void {
    const fullName = `${componentId}/${methodName}`
    this.localHandlers.set(fullName, handler)
    return () => {
      this.localHandlers.delete(fullName)
    }
  }

  // ── 订阅后端推送 ──

  onNotification(method: string, handler: (params: any, headers: Record<string, string>) => void): () => void {
    const handlers = this.notificationHandlers.get(method) || []
    handlers.push(handler)
    this.notificationHandlers.set(method, handlers)
    return () => {
      const list = this.notificationHandlers.get(method) || []
      const idx = list.indexOf(handler)
      if (idx >= 0) list.splice(idx, 1)
    }
  }

  // ── 私有方法 ──

  /** 一次 onmessage 解出的帧按到达顺序逐帧处理（通知的派发顺序由此保证） */
  private async consumeFrames(frames: Frame[]): Promise<void> {
    for (const frame of frames) await this.consumeFrame(frame)
  }

  private async consumeFrame(frame: Frame): Promise<void> {
    // A5 的旧数字 id 兼容先于核心分诊（见文件末尾的 withLegacyNumericId）。「带 Route-Id 的
    // 回包只按 raw 关联」由核心保证（规范 M-11）：未命中的回包以 unmatched 交回，这里亮出来
    const normalized = withLegacyNumericId(frame)
    // 通知处理器看到的是键小写的帧头表（与迁移前的手工解析一致）
    const headers = headersOf(normalized)
    const inbound = await this.endpoint.onFrame(normalized)
    switch (inbound.kind) {
      case 'consumed':
        return
      case 'request':
        await this.serve(inbound.request)
        return
      case 'notification':
        this.dispatchNotification(inbound.notification.method, inbound.notification.params, headers)
        return
      // 客户端没有可中止的本地处理：cancel 意图只标在核心的请求上下文上（ctx.isCancelled()）
      case 'cancelRequested':
        return
      case 'unmatched':
        logUnmatched(frame)
    }
  }

  /** 入站请求：派给 registerMethod 注册的本地方法，恰好回一次（终态记账与 Mode: final 由核心负责） */
  private async serve(ctx: IncomingRequest): Promise<void> {
    const method = ctx.method
    const handler = this.localHandlers.get(method)
    const componentId = method.split('/')[0] || 'unknown'
    if (!handler) {
      await ctx.respondError(-32601, `Method not found: ${method}`, {
        componentId,
        log: `No handler registered for ${method}`,
      })
      return
    }
    try {
      await ctx.respond(await handler(ctx.params))
    } catch (err: any) {
      await ctx.respondError(-32603, err.message || 'Internal error', {
        componentId,
        log: err.stack || err.toString(),
      })
    }
  }

  /**
   * 派发一条 notification 给所有已通过 onNotification 注册的 handler。
   * Mock 模式下由 Mock 通知桥接调用（模拟后端推送），与真实 WebSocket 通知走同一派发路径。
   * @param headers 真实路径传入解析出的帧头；Mock 桥接省略时默认空对象
   */
  dispatchNotification(method: string, params: any, headers: Record<string, string> = {}): void {    const handlers = this.notificationHandlers.get(method) || []
    handlers.forEach((h) => {
      queueMicrotask(() => {
        try {
          h(params, headers)
        } catch (e) {
          console.error('[WS] notification handler error:', e)
        }
      })
    })
  }

  /**
   * 派发一条入站 Request 给 registerMethod 注册的本地方法处理者（14B 人通道：
   * flow/requestInput·requestApproval 模拟后端服务端调用）。
   * Mock 模式由 Mock 桥接调用；真实连接下入站 Request 经帧层 consumeFrame → serve
   * 走同一 handler 表（本方法是 mock/测试注入路径，不重复发帧）。
   * 返回 handler 结果（ACK 载荷）；无 handler 时抛 -32601（与帧层行为一致，
   * 上游 mock 据此保持 delivery Pending 演进退避剧本）。
   */
  async dispatchRequest(method: string, params: any): Promise<any> {
    const handler = this.localHandlers.get(method)
    if (!handler) {
      const err: any = new Error(`Method not found: ${method}`)
      err.code = -32601
      throw err
    }
    return handler(params)
  }

  // ── 心跳（半开连接检测）──

  /**
   * 应用层心跳（idle watchdog + 空闲期保活 ping，2026-11-18 由"单次 ping 8s 必须回包"改造）：
   *
   * - **判死（双确认）**：lastReadAt（onmessage 帧级打点）超过 heartbeatIdleMs 无任何
   *   入站数据时不立即判死——先发一拍探活 ping 给 heartbeatProbeMs 窗口，窗口内任何
   *   入站帧（pong/业务帧皆算，onmessage 不受定时器节流）即刷新 lastReadAt 免死，
   *   仍零入站才真判死——后台节流误杀防线（见 heartbeatProbeMs 注释）。业务流量本身
   *   就是活性证明，大帧/恢复风暴排队期间永不误杀（旧判据只认自己那发 ping 的响应，
   *   ping 排在业务响应队尾即超窗误杀，实测 8h 闲置后首波恢复即中招）。对齐 Rust
   *   两侧语义（melon-client 字节级打点+独立 watchdog）。
   * - **保活**：空闲超过一个 tick 才发一拍 health/ping——半开连接（NAT/代理静默
   *   断开，浏览器不触发 onclose）依赖探测流量检出；同时刷新对端 melon-server 的
   *   idle watchdog（25s）视角的活跃。连接失败/响应异常不判死——那是 onclose/重连
   *   链路的职责，此处只看"有没有任何字节进来"。
   *
   * authorize 成功（consumeAuthorizeResult / registerLocal）后启动。target 为
   * #core-info 信息面门面（权限体系 §5.2：普通用户 scope 不含 #host，心跳是良性读）。
   */
  private startHeartbeat() {
    this.stopHeartbeat()
    if (isMockEnabled()) return
    this.lastReadAt = Date.now()
    this.heartbeatTimer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return
      const idleMs = Date.now() - this.lastReadAt
      if (idleMs > this.heartbeatIdleMs) {
        // 超龄先双确认再判死：后台节流恢复的首个 tick 常态性超龄，链路多为健康
        if (this.heartbeatProbing) return // 探活窗口进行中，等确认回调裁决
        this.heartbeatProbing = true
        const readAtProbe = this.lastReadAt // 探活发起时的入站打点快照
        console.warn(
          `[WS] heartbeat: ${idleMs}ms 无任何入站数据，发探活 ping 双确认（${this.heartbeatProbeMs}ms 窗口）`,
        )
        void this.call('#core-info', 'health/ping').catch(() => {
          /* 发送层失败不裁决生死（半开下 send 仍可能"成功"）；判死只看探活窗口内有没有字节进来 */
        })
        this.probeTimer = setTimeout(() => {
          this.probeTimer = null
          this.heartbeatProbing = false
          // 快照未动 = 整个探活窗口零入站（pong/业务帧皆会刷新 lastReadAt）= 真死。
          // 用快照比对而非时间差：pong 时刻与窗口边界的毫秒抖动不参与裁决
          if (this.lastReadAt === readAtProbe) {
            console.warn(`[WS] heartbeat: 探活窗口（${this.heartbeatProbeMs}ms）内无任何入站数据，判定连接死亡`)
            this.handleDeadConnection()
          }
        }, this.heartbeatProbeMs)
        return
      }
      // 空闲超过一个 tick 才发探测（有业务流量时跳过——对端视角我们仍是活跃的）
      if (idleMs >= this.heartbeatInterval) {
        void this.call('#core-info', 'health/ping').catch(() => {
          /* 连接层失败由 onclose/重连链路处理；判死只看入站空闲 */
        })
      }
    }, this.heartbeatInterval)
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
    if (this.probeTimer) {
      clearTimeout(this.probeTimer)
      this.probeTimer = null
    }
    this.heartbeatProbing = false
  }

  /**
   * 心跳超时判定连接死亡：本地立即按断线处理，不等 onclose——半开状态下 close
   * 握手可能长时间挂起。置空 this.ws 后旧 socket 迟到的 onclose 被 stale 守卫忽略。
   */
  private handleDeadConnection() {
    const sock = this.ws
    this.ws = null
    try {
      sock?.close()
    } catch {
      /* 忽略关闭异常 */
    }
    this.handleConnectionLost()
  }

  // ── 断线收尾与重连 ──

  /**
   * 连接丢失公共收尾（onclose 非 4001 路径 / 心跳超时路径共用）：复位状态、
   * 击落全部 pending、停心跳；非主动断开且未放弃时调度自动重连。
   */
  private handleConnectionLost() {
    const wasDisconnecting = this.disconnecting
    this.ws = null
    this.stopHeartbeat()
    authState.isConnected = false
    // 断线时连接不可用：isReady=false（App.vue watch 不再触发工作区重载）。
    // 保留 isAuthenticated（UI 不闪登录页），重连后 onopen 用缓存凭据 re-authorize。
    authState.isReady = false
    authState.isConnecting = false
    this.endpoint.onDisconnected()
    this.authPromise = null
    this.disconnecting = false

    // 无凭据且未认证（登录前连接失败 / 凭据已按 -32111 弃置 / token 静默登录失败）：
    // 不调度重连——否则无凭据连接等 30s 被服务端 auth timeout 踢出后陷入无限
    // 「连上→被踢→重连」循环（与 melon-mobile client.ts 同构修复）
    if (!wasDisconnecting && !this.reconnectGaveUp && (this.savedAuth || authState.isAuthenticated)) {
      this.scheduleReconnect()
    }
  }

  /**
   * 连续重连失败达上限：放弃并回未认证态（落登录页由 UI 消费状态实现），
   * lastError 给出原因（LoginView 状态行展示）。savedAuth 弃置——防登录页再次
   * connect 时 onopen 自动以旧 token re-authorize 与用户手动登录竞争（同
   * disconnect 清凭据语义）；localStorage token 不动（「记住我」语义保留）。
   */
  private giveUpReconnect() {
    console.error(`[WS] giving up after ${this.maxReconnectAttempts} failed reconnect attempts`)
    this.reconnectGaveUp = true
    // 清掉可能已排程的重连定时器（onerror/onclose 双路径都会调度，以先到达者为准）
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.reconnectAttempts = 0
    this.reconnectDelay = 1000
    this.savedAuth = null
    // D3：放弃重连时一并清 sticky（下次 connect 重跑完整候选链）
    this.stickyWsUrl = null
    authState.isConnecting = false
    authState.isAuthenticated = false
    authState.lastError = '无法连接到后端服务，请确认后端已启动后重新登录'
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
    }

    console.log(`[WS] scheduling reconnect in ${this.reconnectDelay}ms`)
    this.reconnectTimer = setTimeout(() => {
      console.log('[WS] attempting to reconnect...')
      this.connect()
        .then(() => {
          console.log('[WS] reconnected successfully')
          this.reconnectDelay = 1000
        })
        .catch((err) => {
          console.error('[WS] reconnect failed:', err)
          this.reconnectAttempts++
          // 桌面 skipAuth 桥（window.melon.skipAuth）无登录页可落，保持无限重试
          const skipAuth = typeof window !== 'undefined' && (window as any).melon?.skipAuth
          // D3 自愈：sticky 候选连续失败达阈值（< giveUp 上限，保证先于放弃）→
          // 清 sticky、复位计数与退避、重跑完整候选链（部署中途切换等场景自恢复，
          // 仅靠刷新页面恢复不可接受；桌面桥候选恒为注入值，无 sticky 需求不受影响）
          if (this.stickyWsUrl && this.reconnectAttempts >= this.stickyHealThreshold) {
            console.warn(
              `[WS] sticky 候选 ${this.stickyWsUrl} 连续 ${this.reconnectAttempts} 次重连失败，清除后重跑候选链`,
            )
            this.stickyWsUrl = null
            this.reconnectAttempts = 0
            this.reconnectDelay = 1000
            // 重跑链是全新一轮：立即以初始退避调度，不再翻倍
            this.scheduleReconnect()
            return
          } else if (!skipAuth && this.reconnectAttempts >= this.maxReconnectAttempts) {
            this.giveUpReconnect()
            return
          }
          this.reconnectDelay = Math.min(this.reconnectDelay * 2, this.maxReconnectDelay)
          this.scheduleReconnect()
        })
    }, this.reconnectDelay)
  }
}

/** raw Route-Id：本客户端恒为 `web-<id>` */
function rawOf(id: string): string {
  return `web-${id}`
}

type ClientError = Error & { code?: number; data?: unknown }

/**
 * 把核心的调用错误映射回本客户端原有的错误对象（规范 §5、D4：保留既有错误类型）：
 * JSON-RPC 错误是带 code / data 的普通 Error；断连是 'Connection closed'（被顶替时是专门文案）；
 * 未连接是 'WebSocket not connected'；raw 命中但 Response id 不匹配是 -32700 的固定文案。
 */
function toClientError(error: unknown, id: string, replacedByOtherDevice: boolean): Error {
  if (!(error instanceof RpcCallError)) return error as Error
  const e = new Error() as ClientError
  switch (error.kind) {
    case 'rpcError':
      e.message = error.message
      e.code = error.code
      e.data = error.data
      break
    case 'notReady':
      e.message = 'WebSocket not connected'
      break
    case 'closed':
      e.message = replacedByOtherDevice ? '该账号已在其它设备登录' : 'Connection closed'
      break
    case 'decode':
      e.code = -32700
      e.message = error.message.includes('does not match request id')
        ? `Response id mismatch: expected ${id}`
        : error.message
      break
    default:
      e.message = error.message
  }
  return e
}

/** 出站通道：把核心交出的帧按规范编码形写到当前 socket（字节与迁移前的手工拼帧一致） */
class WebSocketTransport implements Transport {
  constructor(private socket: () => WebSocket | null) {}

  send(frame: Frame): Promise<void> {
    try {
      this.trySend(frame)
      return Promise.resolve()
    } catch (e) {
      return Promise.reject(e)
    }
  }

  trySend(frame: Frame): void {
    const ws = this.socket()
    if (!ws || ws.readyState !== WebSocket.OPEN) throw new SendError('closed')
    ws.send(encodeFrame(frame))
  }
}

/** 通知处理器看到的帧头：键小写（与迁移前的手工解析一致），扩展头原样并入 */
function headersOf(frame: Frame): Record<string, string> {
  const headers: Record<string, string> = { 'content-length': String(frame.body.length) }
  if (frame.binary) headers['binary-length'] = String(frame.binary.length)
  const { target, source, routeId, mode } = frame.header
  if (target !== undefined) headers.target = target
  if (source !== undefined) headers.source = source
  if (routeId !== undefined) headers['route-id'] = routeId
  if (mode !== undefined) headers.mode = mode
  for (const [name, value] of frame.header.ext) headers[name.toLowerCase()] = value
  return headers
}

/** body 是带 id 字段的 JSON 对象（Response 或 Request 形态）时返回它，否则 null */
function messageWithId(frame: Frame): Record<string, unknown> | null {
  if (frame.body.length === 0) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder().decode(frame.body))
  } catch {
    return null
  }
  return typeof parsed === 'object' && parsed !== null && 'id' in parsed
    ? (parsed as Record<string, unknown>)
    : null
}

/**
 * 未命中任何在途调用的帧。回包带着本端不认识的 Route-Id，说明关联已经出了问题（错投，或调用
 * 在本端收敛之后终态才到）：核心不按 id 再关联（规范 M-11），原样交回来；这里用 warn 亮出来
 * 便于排查，不让它被静默吞掉。与本端无关的通知等其它未命中帧只记 debug。
 */
function logUnmatched(frame: Frame): void {
  const msg = messageWithId(frame)
  if (msg && typeof msg.method !== 'string') {
    console.warn('[WS] 回包没有关联到本端任何在途调用，已丢弃（Route-Id 不是本端在途调用的 raw）：', {
      routeId: frame.header.routeId,
      id: msg.id === undefined ? null : msg.id,
    })
    return
  }
  console.debug('[WS] unmatched inbound frame dropped:', frame.header.routeId)
}

/**
 * A5：旧服务端可能把数字 id 原样回带（无 Route-Id / Mode 的旧形态回包）。核心只按字符串 id
 * 兜底，这里在交给核心之前把数字 id 规范成字符串。入站 Request 的 id 不动（A8：原样回带）。
 */
function withLegacyNumericId(frame: Frame): Frame {
  const { routeId, mode } = frame.header
  if (routeId !== undefined || mode !== undefined) return frame
  const msg = messageWithId(frame)
  if (!msg || typeof msg.id !== 'number' || !Number.isInteger(msg.id) || typeof msg.method === 'string') {
    return frame
  }
  return { ...frame, body: new TextEncoder().encode(JSON.stringify({ ...msg, id: String(msg.id) })) }
}


export const rpcClient = new JsonRpcClient()
