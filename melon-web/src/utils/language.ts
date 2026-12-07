// 语言推断工具 — 后缀 → languageId 的唯一来源（useModelManager / ProjectPanel 等统一调用）
// 阶段5设计：未公开的设计文档 §1.3、未公开的设计文档 §6.1
// language-registry：EXT_TO_LANGUAGE 改为注册表驱动（未公开的设计文档 §2），
// 数据源 = useLanguageRegistry.extMap（内置默认 + languages/{lang} 配置覆盖，支持热刷新）。

import { useLanguageRegistry } from '@/composables/useLanguageRegistry'

const { extMap } = useLanguageRegistry()

/**
 * 后缀 → languageId 映射（注册表派生的只读视图）。
 * 保留导出兼容既有测试/消费方；加载注册表前为内置默认表。
 */
export const EXT_TO_LANGUAGE: Record<string, string> = new Proxy(
  {},
  {
    get: (_target, prop: string) => extMap.value[prop],
    has: (_target, prop: string) => prop in extMap.value,
    ownKeys: () => Reflect.ownKeys(extMap.value),
    getOwnPropertyDescriptor: (_target, prop) =>
      prop in extMap.value
        ? { configurable: true, enumerable: true, value: extMap.value[prop as string] }
        : undefined,
  },
)

/** 从文件路径推断 Monaco languageId */
export function inferLanguageFromPath(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase() ?? ''
  return extMap.value[ext] ?? 'plaintext'
}
