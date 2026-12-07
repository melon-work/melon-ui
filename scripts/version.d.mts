// scripts/version.mjs 的类型声明：给从 TypeScript 引入它的配置文件用
// （melon-web 的 vite.config.ts、vitest.config.ts）。实现由 Melon 的发布工具在导出时生成。

/**
 * 给 vite / vitest 配置的 define 用的四个常量（值已 JSON.stringify），返回的就是 define 的内容。
 * 公开快照里四个值是固化的，pkgDir 不参与计算，保留只是为了与源仓库的签名一致。
 */
export function versionDefine(pkgDir: string | URL): Promise<Record<string, string>>
