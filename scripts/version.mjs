// 由 Melon 的发布工具在导出时生成，不要手工修改。
//
// Melon 在一个仓库里开发，那里的 scripts/version.mjs 按提交序号算构建标识、按 melon-protocol
// 这个 crate 的版本算协议版本。本仓库是那个仓库按标签发布的快照：没有它的目录，也不带着它的
// git 历史，所以这里直接给出该快照的常量——标签 v0.1.1448 的源码构建出来的前端就报告 0.1.1448。
//
// versionDefine 与源仓库的同名函数签名一致：melon-web 的 vite.config.ts 与 vitest.config.ts
// 调用它，把返回值用作 define。参数在这里用不上，保留只是为了签名一致。

/** 给 vite / vitest 配置的 define 用的四个常量（值已 JSON.stringify），返回的就是 define 的内容 */
export async function versionDefine() {
  // 各值是 JSON.stringify 之后的形式（字符串带引号），vite / vitest 原样拿去替换标识符
  return {
    __MELON_VERSION__: '"0.1.1448"',
    __MELON_COMMIT__: '"ae2fd3735"',
    __MELON_DIRTY__: 'false',
    __PROTOCOL_VERSION__: '"1.2.1"',
  }
}
