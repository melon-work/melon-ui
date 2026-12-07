import { reactive } from 'vue'
import { rpcClient, authState } from '@/api/client'
import { listProfiles, getActiveId, getToken, clearToken } from '@/api/profiles'

export type BootPhase = 'booting' | 'ready' | 'error'

/**
 * 启动画面（splash）状态机：web/desktop 统一首屏。
 *
 * 背景：desktop 跳过登录时登录页仍闪现--isAuthenticated 初始为 false，而自动注册
 * （connect -> register skipAuth 短路）是异步的，LoginView 会先挂载若干帧才被替换。
 * 引入 splash 三态后，web/desktop 首帧统一渲染启动画面，消除该竞态。
 *
 * - booting: 显示启动画面
 * - ready:   退出 splash。web -> 登录页；desktop -> 已认证直接进 IDE（LoginView 永不挂载）
 * - error:   desktop / remote 无登录页兜底，连接/注册失败停在 splash 显示错误 + 重试按钮
 */
export const bootState = reactive({
  phase: 'booting' as BootPhase,
  status: '正在连接服务...',
  error: '',
})

/** Electron 桌面壳在页面加载前注入 window.melon，同步可读、零等待 */
export function isDesktopMode(): boolean {
  return typeof window !== 'undefined' && !!(window as any).melon?.isDesktop
}

/**
 * 切换 profile 后的全量状态复位（D2 方案 A）：TitleBar 实例切换器 / LoginView
 * profile chips 共用入口。收敛为独立函数便于单测替换（jsdom 无法 stub location.reload）。
 */
export function reloadApp(): void {
  location.reload()
}

/** splash 最短展示时长：本地 WS 毫秒级完成，不设下限会一闪而过 */
const MIN_SPLASH_MS = 500
/** connect 兜底超时：WS 握手悬挂时不能永远停在启动画面 */
const CONNECT_TIMEOUT_MS = 10_000
/** 证书确认弹窗挂起期间的 connect 兜底超时（人工确认量级，与 client 侧 certDialogTimeoutMs 对齐） */
const CERT_DIALOG_CONNECT_TIMEOUT_MS = 300_000

/** 证书确认期间的兜底放宽通道（raceConnectTimeout 装填，wireDesktopCertEvents 触发） */
let extendConnectTimeout: (() => void) | null = null

/**
 * connect 兜底超时竞速（可放宽变体）：默认 CONNECT_TIMEOUT_MS 判负；证书确认弹窗
 * 弹出（dialog 事件）时放宽到 CERT_DIALOG_CONNECT_TIMEOUT_MS——桌面 wss 首连 TOFU
 * 人工核对指纹耗时超过默认兜底，不放宽会先落 error 态闪「无法连接」。
 */
function raceConnectTimeout(p: Promise<void>, message: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error(message))
    const timer = setTimeout(fail, CONNECT_TIMEOUT_MS)
    extendConnectTimeout = () => {
      clearTimeout(timer)
      extendConnectTimeout = null
      setTimeout(fail, CERT_DIALOG_CONNECT_TIMEOUT_MS)
    }
    p.then(
      () => {
        clearTimeout(timer)
        extendConnectTimeout = null
        resolve()
      },
      (e) => {
        clearTimeout(timer)
        extendConnectTimeout = null
        reject(e)
      },
    )
  })
}

/** 桌面壳证书确认事件形态（preload cert.onEvent 透传，与 main.ts sendCertEvent 对齐） */
type DesktopCertEvent = { type: 'dialog' | 'trusted' | 'rejected'; host: string }

/** 已接线的 cert.onEvent 引用（preload API 单实例只接一次；测试按引用变化重接） */
let wiredCertOnEvent: unknown = null

/**
 * 桌面壳证书确认事件接线（runBoot 首次调用时生效；浏览器形态无 window.melon.cert，
 * 静默跳过）。wss 首连 TOFU 的确认弹窗由主进程弹出（渲染层拿不到证书细节）：
 * - dialog：握手与 boot 兜底均放宽到人工确认量级（连接交给 client.handleDesktopCertEvent
 *   挂起等待，splash 维持「正在连接」而非先报错）。
 * - trusted：若 boot 已因超时落 error 态，自动重跑启动流程——信任此刻已持久化，
 *   重跑即连上（等价自动按下「重试」按钮；此前须重启应用才能恢复）。
 */
function wireDesktopCertEvents(): void {
  const onEvent = (window as any).melon?.cert?.onEvent
  if (typeof onEvent !== 'function' || onEvent === wiredCertOnEvent) return
  wiredCertOnEvent = onEvent
  onEvent((ev: DesktopCertEvent) => {
    rpcClient.handleDesktopCertEvent(ev)
    if (ev.type === 'dialog' && bootState.phase === 'booting') {
      extendConnectTimeout?.()
    } else if (ev.type === 'trusted' && bootState.phase === 'error') {
      void runBoot()
    }
  })
}

/** 已接线的 backend.onExited 引用（单实例接线，同 wiredCertOnEvent 模式） */
let wiredBackendOnExited: unknown = null

/**
 * 桌面壳后端子进程退出事件接线（runBoot 首次调用生效；浏览器形态无此 API 静默跳过）。
 * 后端死亡后桥（main 进程 8016）仍在监听，前端重连永远成功却无应答，表现为无限
 * "正在重连"横幅——接此事件显式落 error 态告知用户须重启应用（2026-11-18 外部
 * taskkill 强杀后端、桌面壳静默装死的事故教训）。
 */
function wireDesktopBackendEvents(): void {
  const onExited = (window as any).melon?.backend?.onExited
  if (typeof onExited !== 'function' || onExited === wiredBackendOnExited) return
  wiredBackendOnExited = onExited
  onExited((info: { code: number | null }) => {
    bootState.phase = 'error'
    bootState.error = `后端进程已退出（code=${info?.code ?? '?'}），正在执行的任务已中断，请重启 Melon Work。`
  })
}

/** connect 并发守卫：撞上自动重连的 "Already connecting" 时等待重试而非直接报错 */
async function connectWithRetry(url?: string): Promise<void> {
  for (let i = 0; i < 3; i++) {
    try {
      return await rpcClient.connect(url)
    } catch (err: any) {
      if (err?.message === 'Already connecting' && i < 2) {
        await new Promise((r) => setTimeout(r, 1000))
        continue
      }
      throw err
    }
  }
  throw new Error('连接后端失败')
}

/**
 * 启动流程（main.ts 首次启动与 splash 重试按钮共用，未公开的设计文档 §5 分支）：
 * 按 activeProfile 分支：
 * - local + desktop：现状路径原样（connect 桥地址 → skipAuth → registerLocal → ready）
 * - local + web：    connect(默认推导) → ready → 登录页（connect 失败不致命，现状语义）
 * - remote（web/desktop 同构）：connect(profile.url) → 有落盘 token 则 loginWithToken
 *                    静默登录（成功直接进 IDE；失败 -32111 清 token 落登录页）；
 *                    连接失败 = splash error + 重试（沿用 desktop 无登录页兜底，D2）。
 *                    desktop 下 skipAuth 桥注入仍在，但**不生效**（见函数内注释）
 *
 * CONNECT_TIMEOUT_MS / connectWithRetry / MIN_SPLASH_MS 守卫全部沿用。
 */
export async function runBoot(): Promise<void> {
  const startAt = Date.now()
  bootState.phase = 'booting'
  bootState.error = ''
  wireDesktopCertEvents()
  wireDesktopBackendEvents()

  // 分支依据：activeProfile（profiles 播种保证至少存在 local）
  const activeId = getActiveId()
  const profile = listProfiles().find((p) => p.id === activeId) ?? null
  const isRemote = profile?.type === 'remote'
  const profileName = profile?.name ?? '服务'
  // splash 文案带目标 profile 名（「正在连接 远程A…」，D2 无感切换体验）
  bootState.status = `正在连接 ${profileName}...`

  // desktop 判定跟随现状：stdio 桥模式（window.melon.skipAuth，由桌面壳预注入）
  const skipAuth = typeof window !== 'undefined' && (window as any).melon?.skipAuth

  // remote 连接失败沿用 desktop 兜底（error + 重试）；local web 失败不致命（登录页自会重连）
  const fatalOnConnectFail = skipAuth || isRemote

  try {
    await raceConnectTimeout(
      connectWithRetry(isRemote && profile?.url ? profile.url : undefined),
      `连接 ${profileName} 超时`,
    )
  } catch (err: any) {
    console.warn('[Boot] WebSocket connection failed:', err)
    if (fatalOnConnectFail) {
      bootState.phase = 'error'
      // 错误文案含 profile 名（remote 用户可辨识是哪个实例连不上）
      bootState.error = isRemote
        ? `无法连接 ${profileName}：${err?.message || err}（请检查地址与网络）`
        : `无法连接后端服务：${err?.message || err}`
      return
    }
  }

  // skipAuth（stdio 桥）仅在 local profile 下生效：desktop 切到 remote 时桥注入仍在
  // （window.melon 由桌面壳无条件预注入），但远程实例必须走真实认证——否则
  // registerLocal 会盖过远程握手（徽章仍「本地」、token 静默登录被 isAuthenticated=true
  // 短路、连接因从未发 authorize 被服务端 auth_timeout 踢掉进重连循环）
  if (skipAuth && !isRemote) {
    bootState.status = '正在初始化...'
    try {
      // stdio 桥接无用户概念（后端身份为固定的 #client-stdio），
      // title 徽章显示中性标识「本地」而非误导性的 admin
      await rpcClient.registerLocal('本地')
    } catch (err: any) {
      bootState.phase = 'error'
      bootState.error = `桌面端初始化失败：${err?.message || err}`
      return
    }
  }

  // remote + 已连接 + 有落盘 token → 静默登录（splash 期间完成，用户无感）；
  // 失败（-32111）清该 profile token → ready 落登录页（地址预填该 profile url）
  if (isRemote && profile && authState.isConnected && !authState.isAuthenticated) {
    const stored = getToken(profile.id)
    if (stored) {
      bootState.status = `正在登录 ${profileName}...`
      try {
        await rpcClient.loginWithToken(stored.username, stored.token)
      } catch (err: any) {
        console.warn('[Boot] token login failed:', err)
        if (err?.code === -32111) {
          clearToken(profile.id)
        }
        // 其余错误同样落登录页（token 保留，重载可再试静默登录）
      }
    }
  }

  const elapsed = Date.now() - startAt
  if (elapsed < MIN_SPLASH_MS) {
    await new Promise((resolve) => setTimeout(resolve, MIN_SPLASH_MS - elapsed))
  }
  bootState.phase = 'ready'
}
