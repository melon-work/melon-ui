// monaco-editor/esm/vs/basic-languages/{lang}/{lang} 子路径 import 的测试桩。
// vitest 的 'monaco-editor' 前缀别名会把 basic-languages 子路径改写到不存在的路径导致解析失败，
// 故在 vitest.config 中将这些子路径指向本桩。导出空 language/conf，
// monaco-setup 的 builtinMonarchs 循环会检测 monarch 无效并跳过（console.warn），不崩溃。
export const language = {}
export const conf = {}
export default {}
