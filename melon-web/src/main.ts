import { createApp } from 'vue'
import App from './App.vue'
import { runBoot } from '@/composables/useBoot'
import { setupMonaco } from '@/utils/monaco-setup'

// Monaco 集中初始化（worker 仅 editor.worker + 禁用内置 TS 诊断），
// 在 createApp/编辑器创建前启动；异步动态加载 worker，editor 创建远晚于此，无竞争。
// 注意：loadTokenizers() 依赖 configApi（需 rpcClient 已连接且已认证），
// 不在此处调用，改在 App.vue 认证完成后的初始化路径中与 initSnippets 一并触发。
void setupMonaco()

// 启动流程（splash 状态机，原 connect/register 逻辑迁入 useBoot.runBoot）：
// web -> splash 退出后进登录页；desktop（skipAuth）-> 自动注册后直接进 IDE，登录页永不挂载
void runBoot()

createApp(App).mount('#app')
