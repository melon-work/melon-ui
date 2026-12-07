/// <reference types="vite/client" />

// 构建时由 vite 的 define 注入的版本常量（vite.config.ts 与 vitest.config.ts 各定义一份，
// 值来自 ../../scripts/version.mjs，规则见 未公开的设计文档 §6）。经 @/version 转出，不要直接用。
declare const __MELON_VERSION__: string
declare const __MELON_COMMIT__: string
declare const __MELON_DIRTY__: boolean
declare const __PROTOCOL_VERSION__: string

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<{}, {}, any>
  export default component
}

declare module '*.json' {
  const value: any
  export default value
}

declare module 'wujie-vue3' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<{}, {}, any>
  export default component
}
