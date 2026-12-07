// ── 用户消息 @路径 解析为 chip 段（纯展示，不影响发送内容）──

export interface UserSeg { type: 'text' | 'chip'; text: string }

/** parseUserText('看下 @src/a.rs 这个') → [text('看下 '), chip('src/a.rs'), text(' 这个')] */
export function parseUserText(text: string): UserSeg[] {
  const segs: UserSeg[] = []
  const re = /@([\w./\\-]+)/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m.index > last) segs.push({ type: 'text', text: text.slice(last, m.index) })
    segs.push({ type: 'chip', text: m[1] })
    last = m.index + m[0].length
  }
  if (last < text.length) segs.push({ type: 'text', text: text.slice(last) })
  return segs
}
