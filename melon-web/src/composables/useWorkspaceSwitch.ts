// ── 可 await 的工作区切换（设计 §3.4）──
//
// 机制选型：App.vue 无 provide 先例，事件总线无 request-response 先例；可 await 的
// 成熟先例是模块级单例（useConfirmDialog 的 resolver、命令注册表 registerHandler）。
// App.vue setup 中经 registerWorkspaceSwitcher 注册实现；OpenFolderDialog（打开文件夹）、
// useProjectCreate（新建项目）等调用方经本模块 await 切换结果：
// - confirmWorkspaceSwitch：仅询问未保存确认，不改任何状态（false=用户取消）
// - switchWorkspace：false=用户取消（尚未发任何 RPC）；RPC 失败向上抛（前端状态未动）

export interface WorkspaceSwitchOptions {
  /** 调用方已完成未保存确认（如 useProjectCreate 先 confirm 后创建再切换） */
  confirmed?: boolean
}

export interface WorkspaceSwitcher {
  /** 是否可以切到 targetRoot（当前无工作区或同一路径时直接 true；否则弹未保存确认） */
  confirm(targetRoot: string): Promise<boolean>
  /** 打开并切换工作区；返回 false=用户取消（未发 RPC），RPC 失败抛出 */
  switch(rootPath: string, opts?: WorkspaceSwitchOptions): Promise<boolean>
}

let impl: WorkspaceSwitcher | null = null

/** App.vue setup 注册实现（传 null 注销——App 卸载时清理，防跨用例残留） */
export function registerWorkspaceSwitcher(switcher: WorkspaceSwitcher | null): void {
  impl = switcher
}

function requireImpl(): WorkspaceSwitcher {
  if (!impl) {
    throw new Error('工作区切换器未注册（App.vue 尚未挂载）')
  }
  return impl
}

/** 仅询问未保存确认：Promise<true>=可切换；false=用户取消（什么都不该发生）。
 *  async 形态保证未注册错误以 rejected promise 传出（调用方统一 await）。 */
export async function confirmWorkspaceSwitch(targetRoot: string): Promise<boolean> {
  return requireImpl().confirm(targetRoot)
}

/** 切换工作区：false=用户取消；异常=RPC 失败（向上抛由调用方展示） */
export async function switchWorkspace(rootPath: string, opts?: WorkspaceSwitchOptions): Promise<boolean> {
  return requireImpl().switch(rootPath, opts)
}
