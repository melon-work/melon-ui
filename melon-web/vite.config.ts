import { defineConfig } from 'vite'
import { resolve } from 'path'
import vue from '@vitejs/plugin-vue'
import { versionDefine } from '../scripts/version.mjs'

// 版本号与协议版本唯一的计算点是 ../scripts/version.mjs（未公开的设计文档 §6.1）：
// 版本号 = 本包 package.json 的前两段 + 提交序号。注入的四个常量（__MELON_VERSION__ 等）由
// versionDefine 给出，它返回的就是 define 的内容。它是异步的（构建标识里的几条 git 命令并发执行），
// 而 vite 会把本文件打包成 CJS、用不了顶层 await，所以配置写成函数形态。
// vitest.config.ts 不读本文件，那边同样调用 versionDefine。
export default defineConfig(async () => ({
  define: await versionDefine(__dirname),
  // 相对路径，兼容 Electron loadFile 与 Web 子路径部署
  base: './',
  root: '.',
  build: {
    outDir: 'dist',
  },
  plugins: [vue()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 5173,
    // dev 形态同源反代：hosted 插件页（/plugins/:id/*）由后端 melon-http 托管
    // （WS 走 VITE_WS_URL 直连，HTTP 静态此前无 dev 通道——部署形态由 nginx 承担）。
    // 面板与设置页 page 型域共用同一入口，均依赖此代理
    proxy: {
      '/plugins': 'http://127.0.0.1:9100',
    },
  },
}))
