// 前端版本与协议版本常量（未公开的设计文档 §6）。
//
// 四个值都是构建时由 vite 的 define 注入的，计算只在 ../../scripts/version.mjs 一处做：
//   __MELON_VERSION__       web 版本号：package.json 的前两段 + 提交序号，例如 0.1.1281
//   __MELON_COMMIT__        提交短哈希（9 位），取不到时是 unknown
//   __MELON_DIRTY__         构建时工作区有未提交改动
//   __PROTOCOL_VERSION__    协议版本：melon-protocol 的 Cargo 版本
// 业务代码只从这里引入，不要在别处直接用 __MELON_*__。

export const MELON_VERSION: string = __MELON_VERSION__
export const MELON_COMMIT: string = __MELON_COMMIT__
export const MELON_DIRTY: boolean = __MELON_DIRTY__
export const PROTOCOL_VERSION: string = __PROTOCOL_VERSION__

/** 构建标识：短哈希，dirty 时加 .dirty。显示成「版本 0.1.1281（7e7078b54）」（与后端同一规则，§4.2） */
export const MELON_BUILD_ID: string = `${MELON_COMMIT}${MELON_DIRTY ? '.dirty' : ''}`
