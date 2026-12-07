import fs from 'node:fs'
import path from 'node:path'

/**
 * 桌面壳运行日志（main 进程事件 + 渲染层 console 转发 + 后端子进程退出记录）。
 *
 * 背景：GUI 进程的 stdout/stderr 无处附着（无控制台），后端子进程退出原因、
 * 渲染层 [WS]/[Boot] 等关键诊断日志此前全部丢失——2026-11-18 后端被外部
 * taskkill 强杀时死因零证据。本模块把桌面壳视角的一手事件落到后端同目录
 * logs/（运行时目录约定），按天后缀滚动（与 melon-sys.log 同款式）。
 *
 * 落盘失败静默（日志器不得反噬主流程）；写放大不敏感（事件量级：连接/退出/
 * 错误，渲染层 console 见 main.ts 的级别过滤）。
 */

/** 单行落盘（自动补时间戳与换行；超长截断防单条巨帧刷屏） */
export function appendDesktopLog(line: string, logsDir: string): void {
  try {
    const day = new Date().toISOString().slice(0, 10)
    const file = path.join(logsDir, `desktop-main.log.${day}`)
    const ts = new Date().toISOString()
    const clipped = line.length > 2000 ? `${line.slice(0, 2000)}…(truncated)` : line
    fs.appendFileSync(file, `${ts} ${clipped}\n`, 'utf8')
  } catch {
    // 静默：磁盘满/权限等场景不阻断主流程
  }
}

/**
 * stderr 尾部环形缓冲：后端子进程退出时把最近的 stderr 附进退出记录
 * （Rust panic 的消息走 stderr 且不进 tracing 文件日志，是死因的最后一手）。
 */
export class StderrTail {
  private chunks: Buffer[] = []
  private size = 0
  constructor(private readonly maxBytes = 8192) {}

  push(chunk: Buffer): void {
    this.chunks.push(chunk)
    this.size += chunk.length
    while (this.size > this.maxBytes && this.chunks.length > 1) {
      this.size -= this.chunks[0].length
      this.chunks.shift()
    }
  }

  /** 当前缓冲内容（可能从半个多字节字符开头——诊断用途可接受） */
  text(): string {
    return Buffer.concat(this.chunks).toString('utf8')
  }
}
