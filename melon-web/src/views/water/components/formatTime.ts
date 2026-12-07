// ── Water 会话日期时间格式化（统一毫秒级时间戳展示）──

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function toValidDate(tsMs?: number | null): Date | null {
  if (typeof tsMs !== 'number' || !Number.isFinite(tsMs) || tsMs <= 0) return null
  const d = new Date(tsMs)
  return Number.isNaN(d.getTime()) ? null : d
}

/** 标准日期时间：`YYYY-MM-DD HH:mm`（每轮结束尾标等主展示用） */
export function formatDateTime(tsMs?: number | null): string {
  const d = toValidDate(tsMs)
  if (!d) return ''
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** 完整日期时间：`YYYY-MM-DD HH:mm:ss`（悬停 title 精确到秒） */
export function formatDateTimeFull(tsMs?: number | null): string {
  const d = toValidDate(tsMs)
  if (!d) return ''
  return `${formatDateTime(tsMs)}:${pad2(d.getSeconds())}`
}

/** 紧凑日期时间：当年显示 `MM-DD HH:mm`，跨年显示 `YYYY-MM-DD HH:mm`（目录/搜索列表用） */
export function formatShortDateTime(tsMs?: number | null, nowYear = new Date().getFullYear()): string {
  const d = toValidDate(tsMs)
  if (!d) return ''
  const md = `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  return d.getFullYear() === nowYear ? md : `${d.getFullYear()}-${md}`
}
