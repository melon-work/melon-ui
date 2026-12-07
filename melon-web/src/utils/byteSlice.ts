// UTF-8 字节区间切片工具（可选）
// rg submatches 的 start/end 是字节区间，前端渲染高亮时按字节切分。
// 纯 ASCII 场景直接 slice；多字节场景用 TextEncoder/TextDecoder 处理。

export function byteSlice(text: string, start: number, end: number): string {
  const encoder = new TextEncoder()
  const bytes = encoder.encode(text)
  const sliced = bytes.slice(start, end)
  return new TextDecoder('utf-8', { fatal: false }).decode(sliced)
}
