// ── 结果截图读取缓存：path → dataUrl（多工具卡共享；TTL 过期/失败 → null）──
// 独立模块而非组件内模块态：组件模块态在测试环境有按实例求值的怪癖，且独立文件
// 单测面更干净。缓存 Promise 本身（并发去重），失败结果不缓存——下次挂载重试。
import { usecomputerApi } from '@/api/water'

const cache = new Map<string, Promise<string | null>>()

export function loadShot(path: string): Promise<string | null> {
  let p = cache.get(path)
  if (!p) {
    p = usecomputerApi
      .readShot(path)
      .then(r => `data:${r.mediaType};base64,${r.data}`)
      .catch(() => null)
    cache.set(path, p)
  }
  return p
}

/** 测试隔离用：清缓存 */
export function clearShotCache(): void {
  cache.clear()
}
