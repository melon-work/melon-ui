import { defineConfig } from 'vitest/config'
import { createRequire } from 'node:module'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'path'
import { versionDefine } from '../scripts/version.mjs'

// 版本号与协议版本唯一的计算点是 ../scripts/version.mjs（未公开的设计文档 §6.1）。
// 注入的四个常量（__MELON_VERSION__ 等）由 versionDefine 给出，它返回的就是 define 的内容。
// 它是异步的（构建标识里的几条 git 命令并发执行），而 vite 会把本文件打包成 CJS、用不了
// 顶层 await，所以配置写成函数形态。本文件不读 vite.config.ts，那边同样调用 versionDefine。
export default defineConfig(async () => ({
  define: await versionDefine(__dirname),
  plugins: [vue()],
  test: {
    environment: 'jsdom',
    globals: true,
    exclude: ['e2e/**', 'node_modules/**'],
    deps: {
      optimizer: {
        web: { enabled: false },
        ssr: { enabled: false },
      },
    },
  },
  resolve: {
    alias: {
      // 同样必须先于通用 'monaco-editor' 别名：MonacoEditor.vue 引入的 css 子路径会被前缀匹配
      // 改写到 __mocks__/monaco-editor.ts/min/... 导致解析失败，且失败发生在 import-analysis 阶段、早于 vi.mock
      // 依赖统一安装在 melon-ui 根（npm workspaces）：monaco-editor 的位置用包解析定位，
      // 不再按 melon-web/node_modules 的相对路径推算
      'monaco-editor/min/vs/editor/editor.main.css': resolve(
        createRequire(__filename).resolve('monaco-editor/package.json'),
        '..',
        'min/vs/editor/editor.main.css'
      ),
      // 必须先于通用 'monaco-editor' 别名：worker 入口指向独立 mock，
      // 否则 ?worker 路径会被前缀匹配改写到 __mocks__/monaco-editor.ts/esm/... 导致解析失败
      'monaco-editor/esm/vs/editor/editor.worker?worker': resolve(
        __dirname,
        'src/__mocks__/editor.worker.ts'
      ),
      // basic-languages 子路径同样会被前缀别名改写，需先指向测试桩（monaco-setup 手动注册内置 Monarch 用）
      'monaco-editor/esm/vs/basic-languages/typescript/typescript': resolve(
        __dirname,
        'src/__mocks__/monaco-language-stub.ts'
      ),
      'monaco-editor/esm/vs/basic-languages/javascript/javascript': resolve(
        __dirname,
        'src/__mocks__/monaco-language-stub.ts'
      ),
      'monaco-editor/esm/vs/basic-languages/python/python': resolve(
        __dirname,
        'src/__mocks__/monaco-language-stub.ts'
      ),
      'monaco-editor/esm/vs/basic-languages/html/html': resolve(
        __dirname,
        'src/__mocks__/monaco-language-stub.ts'
      ),
      'monaco-editor/esm/vs/basic-languages/css/css': resolve(
        __dirname,
        'src/__mocks__/monaco-language-stub.ts'
      ),
      'monaco-editor/esm/vs/basic-languages/cpp/cpp': resolve(
        __dirname,
        'src/__mocks__/monaco-language-stub.ts'
      ),
      '@': resolve(__dirname, 'src'),
      'monaco-editor': resolve(__dirname, 'src/__mocks__/monaco-editor.ts'),
    },
  },
}))
