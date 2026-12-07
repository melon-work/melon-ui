/**
 * 任务输出文本的行缓冲、容错解码与净化（OutputView 渲染前预处理）。
 *
 * 输出面板消费的是子进程原始字节（后端 base64 透传），两类历史显示问题在此收口：
 * 1. ANSI 转义序列未剥离——ESC 等控制字符在 DOM 中渲染为方框（tofu），
 *    `\x1b[33m` 等残屑显示为可见文字，`\r` 单行重绘（进度条）堆积成重复行；
 * 2. 强制 UTF-8 解码——中文 Windows 子进程按 OEM 代码页（GBK/CP936）输出的
 *    字节全部解码为 U+FFFD 替换符（显示为带问号的方框）。
 */

/** ANSI 转义序列：CSI（SGR/EL/ED/CUP…）、OSC（含 cargo 超链接）、DCS/PM/APC 字符串、charset 选择与其余两字符 ESC 序列（最终字节为任意可见 ASCII，含 ESC 7/8、ESC = 等） */
const ANSI_ESCAPE_RE =
  /\x1b(?:\[[0-9;:?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[PX^_][^\x1b]*\x1b\\|\([ -/]?[@-Z]|[0-~])/g

/** 残余 C0 控制字符与 DEL（保留 \t；\n 分行前已处理，\r 由 cleanOutputLine 单独处理） */
const CONTROL_CHARS_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g

export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_RE, '')
}

/**
 * 净化单行输出文本：取 `\r` 重绘后的最终内容、剥离 ANSI 转义、剔除残余控制
 * 字符与 BOM（U+FEFF 首行残留同样显示为方框）。
 */
export function cleanOutputLine(line: string): string {
  // \r 单行重绘的终端语义是回到行首覆盖输出，近似取最后一个非空段
  //（取最后一段会把行尾孤立 \r——如 \r\n 残留——变成空行，丢失整行内容）
  const lastSegment = line.split('\r').filter((s) => s !== '').pop() ?? ''
  return stripAnsi(lastSegment)
    .replace(CONTROL_CHARS_RE, '')
    .replace(/\uFEFF/g, '')
}

/** UTF-8 严格解码器：非法字节抛 TypeError，用作"是否 UTF-8"的判定 */
const strictUtf8Decoder = new TextDecoder('utf-8', { fatal: true })
const lossyUtf8Decoder = new TextDecoder()

// GBK（label 实际映射 GB18030）为浏览器/Node TextDecoder 标准 label；
// 极端运行时不支持时降级为 UTF-8 宽松解码，不容错启动
let gbkDecoder: TextDecoder | null = null
try {
  gbkDecoder = new TextDecoder('gbk')
} catch {
  gbkDecoder = null
}

/**
 * 行级容错解码：先按 UTF-8 严格解码（ASCII/UTF-8 内容零成本命中），
 * 失败则按 GBK 重解（中文 Windows 子进程 OEM 输出），再失败退 UTF-8 宽松
 * （非法字节成 U+FFFD，不抛错）。按行解码避免了 chunk 边界切断多字节
 * 字符造成的误判。
 */
export function decodeOutputLine(bytes: Uint8Array): string {
  try {
    return strictUtf8Decoder.decode(bytes)
  } catch {
    if (gbkDecoder) {
      try {
        return gbkDecoder.decode(bytes)
      } catch {
        // GBK 几乎不抛错，兜底走宽松 UTF-8
      }
    }
    return lossyUtf8Decoder.decode(bytes)
  }
}

/** 无换行缓冲上限：超过即强制 flush 为一行，防止进度条类流（只 \r 重绘不换行）无限堆积 */
const PENDING_FLUSH_THRESHOLD = 1 << 20

export interface OutputLineSplitter {
  /** 追加一个输出 chunk，返回其中包含的完整行（不含换行符） */
  append(chunk: Uint8Array): Uint8Array[]
  /** 冲出未换行的残余缓冲并清空（任务终态/流结束调用，否则无尾换行的最后一行会滞留） */
  flush(): Uint8Array[]
}

/**
 * 字节级行缓冲器：把追加的 chunk 按 `\n`（0x0A）切出完整行，未换行的尾部
 * 留待下一 chunk。跨 chunk 的行不再被拆断（旧行为直接按 chunk split 导致
 * 行中间断成两条），行级解码也因此不受 chunk 边界影响。
 * 行尾的 `\r`（来自 `\r\n`）保留在行字节内，由 cleanOutputLine 统一吞掉。
 */
export function createOutputLineSplitter(): OutputLineSplitter {
  let pending: Uint8Array = new Uint8Array(0)

  const concat = (a: Uint8Array, b: Uint8Array): Uint8Array => {
    if (a.length === 0) return b
    const out = new Uint8Array(a.length + b.length)
    out.set(a)
    out.set(b, a.length)
    return out
  }

  const append = (chunk: Uint8Array): Uint8Array[] => {
    if (chunk.length > 0) pending = concat(pending, chunk)

    let lastNl = -1
    for (let i = pending.length - 1; i >= 0; i--) {
      if (pending[i] === 0x0a) {
        lastNl = i
        break
      }
    }

    if (lastNl === -1) {
      if (pending.length < PENDING_FLUSH_THRESHOLD) return []
      return flush()
    }

    const pendingNext = pending.slice(lastNl + 1)
    const complete = pending.subarray(0, lastNl)
    pending = pendingNext

    const lines: Uint8Array[] = []
    let start = 0
    for (let i = 0; i <= complete.length; i++) {
      if (i === complete.length || complete[i] === 0x0a) {
        lines.push(complete.slice(start, i))
        start = i + 1
      }
    }
    return lines
  }

  const flush = (): Uint8Array[] => {
    if (pending.length === 0) return []
    const flushed = pending
    pending = new Uint8Array(0)
    return [flushed]
  }

  return { append, flush }
}
