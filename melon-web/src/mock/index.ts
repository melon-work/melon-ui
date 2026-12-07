// Mock registration center — aggregates all domain mock handlers

import { loginMock, prepareMock } from './auth'
import {
  readFileMock,
  readDirMock,
  writeFileMock,
  mkdirMock,
  rmMock,
  renameMock,
  copyMock,
  statMock,
  watchMock,
  unwatchMock,
  getHomeDirMock,
  getCwdMock,
  getPlatformMock,
  getDrivesMock,
  writeFileBase64Mock,
} from './fs'
import {
  openFolderMock,
  loadMock,
  createProjectMock,
  listTemplatesMock,
  closeMock,
  getInfoMock,
  getRecentMock,
  documentOpenedMock,
  documentChangedMock,
  documentSavedMock,
  documentClosedMock,
  getOpenDocumentsMock,
} from './workspace'
import { minimizeMock, maximizeMock, closeMock as windowCloseMock } from './window'
import * as terminalMock from './terminal'
import * as taskMock from './task'
import * as flowMock from './flow'
import * as testMock from './test'
import * as configMock from './config'
import * as lspMock from './lsp'
import * as searchMock from './search'
import * as gitMock from './git'
import * as aiMock from './ai'
import { waterMockHandlers } from './water'
import * as contributionMock from './contribution'
import * as pluginMock from './plugin'
import * as marketMock from './market'
import * as entityMock from './entity'
import * as userMock from './user'

export type MockHandler = (params: any) => any

/**
 * 包装 workspace 打开类 handler（openFolder/load）：
 * 调原 handler 后 dispatch 'workspace/opened' 通知，复刻真实后端行为
 * （前端 App.vue 依赖该通知注入 AI/task/git 工作区上下文）。
 * rpcClient 动态 import 避免循环依赖（同 initMockNotificationBridge 模式）。
 */
function wrapWorkspaceOpened(handler: MockHandler): MockHandler {
  return (params: any) => {
    const result = handler(params)
    const rootPath = result?.rootPath || params?.rootPath || params?.path
    if (rootPath) {
      import('./../api/client').then(({ rpcClient }) => {
        rpcClient.dispatchNotification('workspace/opened', {
          rootPath,
          name: result?.name || '',
        })
      })
    }
    return result
  }
}

// ── 配置 Mock ──
// 阶段7 起通用 mockConfigStore（去 editor 特判）；阶段10 Task 9 抽取至 ./config.ts。
// 语义注释见 config.ts 头部（shared 广播 config/changed / private 静默 / delete 缺失 -32001）。

export const mockHandlers: Record<string, MockHandler> = {
  // 未公开的设计文档 §9：握手帧 mock——prepare 固定 salt，authorize 接受 secret/token 任一形态
  'client/prepare': prepareMock,
  // 认证后 prepare 走 #core-user user/prepare（passwordKdf.prepareAndDerive 按连接态分流）
  'user/prepare': prepareMock,
  'client/authorize': loginMock,
  // User（权限体系 PR-2 分域：#core-user 身份+自服务 / #core-auth 管理员域编排；
  // mockCall 按 method 键派发，target 不参与）
  'user/list': userMock.userListMock,
  'user/update': userMock.userUpdateSelfMock,
  'user/updatePassword': userMock.userUpdateSelfPasswordMock,
  'user/authenticate': userMock.userAuthenticateMock,
  'user/sessionList': userMock.userSessionListSelfMock,
  'user/sessionRevoke': userMock.userSessionRevokeSelfByIdMock,
  'user/sessionRevokeSelf': userMock.userSessionRevokeSelfMock,
  // #core-auth 管理员域
  'useradmin/createUser': userMock.userCreateMock,
  'useradmin/removeUser': userMock.userDeleteMock,
  'useradmin/updateDisplayName': userMock.userAdminUpdateDisplayNameMock,
  'useradmin/resetPassword': userMock.userUpdatePasswordMock,
  'useradmin/sessionList': userMock.userSessionListMock,
  'useradmin/sessionRevoke': userMock.userSessionRevokeMock,
  'scope/get': userMock.scopeGetMock,
  'scope/set': userMock.scopeSetMock,
  'client/list': userMock.clientListMock,
  'fs/readFile': readFileMock,
  'fs/readDir': readDirMock,
  'fs/writeFile': writeFileMock,
  'fs/mkdir': mkdirMock,
  'fs/rm': rmMock,
  'fs/rename': renameMock,
  'fs/copy': copyMock,
  'fs/stat': statMock,
  'fs/watch': watchMock,
  'fs/unwatch': unwatchMock,
  'fs/getHomeDir': getHomeDirMock,
  'fs/getCwd': getCwdMock,
  'fs/getPlatform': getPlatformMock,
  'fs/getDrives': getDrivesMock,
  'fs/writeFileBase64': writeFileBase64Mock,
  // workspace/openFolder & load：包装（真实后端在 load 后会主动发 workspace/opened
  // 通知，前端 App.vue 依赖该通知注入 AI/task/git 工作区上下文；Mock 同步 handler
  // 不会发，导致 mock e2e 中 rootPath 永不设置 -> AI 会话面板空。包装后补发通知）
  'workspace/openFolder': wrapWorkspaceOpened(openFolderMock),
  'workspace/load': wrapWorkspaceOpened(loadMock),
  'workspace/createProject': createProjectMock,
  'workspace/listTemplates': listTemplatesMock,
  'workspace/close': closeMock,
  'workspace/getInfo': getInfoMock,
  'workspace/getRecent': getRecentMock,
  'workspace/documentOpened': documentOpenedMock,
  'workspace/documentChanged': documentChangedMock,
  'workspace/documentSaved': documentSavedMock,
  'workspace/documentClosed': documentClosedMock,
  'workspace/getOpenDocuments': getOpenDocumentsMock,
  'window/minimize': minimizeMock,
  'window/maximize': maximizeMock,
  'window/close': windowCloseMock,
  // Terminal (#core-terminal)
  'terminal/create': terminalMock.createMock,
  'terminal/write': terminalMock.writeMock,
  'terminal/resize': terminalMock.resizeMock,
  'terminal/kill': terminalMock.killMock,
  'terminal/list': terminalMock.listMock,
  // Task (#core-task)
  'task/list': taskMock.listMock,
  'task/run': taskMock.runMock,
  'task/stop': taskMock.stopMock,
  'task/getStatus': taskMock.getStatusMock,
  'task/getOutput': taskMock.getOutputMock,
  'task/getRunning': taskMock.getRunningMock,
  'task/reload': taskMock.reloadMock,
  // Task 阶段10：DAG / 导入
  'task/import': taskMock.importMock,
  'task/stopDag': taskMock.stopDagMock,
  'task/getDagStatus': taskMock.getDagStatusMock,
  'task/listDags': taskMock.listDagsMock,
  // Flow (#core-flow，阶段11)
  'flow/list': flowMock.listMock,
  'flow/get': flowMock.getMock,
  'flow/import': flowMock.importMock,
  'flow/delete': flowMock.deleteMock,
  'flow/run': flowMock.runMock,
  'flow/stop': flowMock.stopMock,
  'flow/pause': flowMock.pauseMock,
  'flow/resume': flowMock.resumeMock,
  'flow/getStatus': flowMock.getStatusMock,
  'flow/listRuns': flowMock.listRunsMock,
  'flow/getRun': flowMock.getRunMock,
  'flow/deleteRun': flowMock.deleteRunMock,
  'flow/resolveApproval': flowMock.resolveApprovalMock,
  'flow/resolveInput': flowMock.resolveInputMock,
  'flow/listGlobal': flowMock.listGlobalMock,
  'flow/importFromGlobal': flowMock.importFromGlobalMock,
  'flow/nodeTypes': flowMock.nodeTypesMock,
  'flow/upgradeDefs': flowMock.upgradeDefsMock,
  'flow/validateDefinition': flowMock.validateDefinitionMock,
  'flow/listVersions': flowMock.listVersionsMock,
  'flow/getVersion': flowMock.getVersionMock,
  // Test (#core-test，阶段9)
  'test/detect': testMock.testDetectMock,
  'test/run': testMock.testRunMock,
  'test/cancel': testMock.testCancelMock,
  'test/getRunning': testMock.testGetRunningMock,
  // LSP (#core-lsp)
  'lsp/initialize': lspMock.initializeMock,
  'lsp/shutdown': lspMock.shutdownMock,
  'lsp/reloadLanguages': lspMock.reloadLanguagesMock,
  'lsp/textDocumentDidOpen': lspMock.didOpenMock,
  'lsp/textDocumentDidChange': lspMock.didChangeMock,
  'lsp/textDocumentDidSave': lspMock.didSaveMock,
  'lsp/textDocumentDidClose': lspMock.didCloseMock,
  'lsp/hover': lspMock.hoverMock,
  'lsp/completion': lspMock.completionMock,
  'lsp/definition': lspMock.definitionMock,
  'lsp/references': lspMock.referencesMock,
  'lsp/documentSymbol': lspMock.documentSymbolMock,
  'lsp/rename': lspMock.renameMock,
  'lsp/formatting': lspMock.formattingMock,
  'lsp/signatureHelp': lspMock.signatureHelpMock,
  'lsp/codeAction': lspMock.codeActionMock,
  'lsp/inlayHint': lspMock.inlayHintMock,
  // Search (#core-search)
  'search/content': searchMock.contentMock,
  'search/files': searchMock.filesMock,
  'search/cancel': searchMock.cancelMock,
  // Config (#core-config，阶段7：去 editor 特判，通用 mockConfigStore + delete/list 新建；阶段10 抽取至 ./config.ts)
  'config/get': configMock.configGetMock,
  'config/set': configMock.configSetMock,
  'config/delete': configMock.configDeleteMock,
  'config/list': configMock.configListMock,
  // Git (#core-git)
  'git/initialize': gitMock.initializeMock,
  'git/shutdown': gitMock.shutdownMock,
  'git/status': gitMock.statusMock,
  'git/stage': gitMock.stageMock,
  'git/unstage': gitMock.unstageMock,
  'git/discard': gitMock.discardMock,
  'git/commit': gitMock.commitMock,
  'git/diffFile': gitMock.diffFileMock,
  'git/branch': gitMock.branchMock,
}

// AI Claude (#plugin-ai-claude) mock 注册
Object.assign(mockHandlers, aiMock.aiMockHandlers)

// Water (#water-agent / #water-llm) mock 注册
Object.assign(mockHandlers, waterMockHandlers)

// 贡献点统一管理面板（#core-info info/* 三面+写面）mock 注册（M4 复评拍板 #4）
Object.assign(mockHandlers, {
  'info/extensionPoints': contributionMock.extensionPointsMock,
  'info/contributions': contributionMock.contributionsMock,
  'info/contributionSwitches': contributionMock.contributionSwitchesMock,
  'info/contributionSetEnabled': contributionMock.contributionSetEnabledMock,
})

// 插件管理（#host plugin/*）mock 注册（阶段 8a + 12C setEnabled）
Object.assign(mockHandlers, {
  'plugin/listInstalled': pluginMock.listInstalledMock,
  'plugin/info': pluginMock.infoMock,
  'plugin/start': pluginMock.startMock,
  'plugin/stop': pluginMock.stopMock,
  'plugin/restart': pluginMock.restartMock,
  'plugin/scan': pluginMock.scanMock,
  'plugin/unload': pluginMock.unloadMock,
  'plugin/setEnabled': pluginMock.setEnabledMock,
  // entity/list（阶段 8c：全实体聚合）
  'entity/list': entityMock.entityListMock,
})

// 插件市场（#core-market）mock 注册（阶段 12B + 12C 完整生命周期八方法）
Object.assign(mockHandlers, {
  'market/list': marketMock.listMock,
  'market/info': marketMock.infoMock,
  'market/plan': marketMock.planMock,
  'market/install': marketMock.installMock,
  'market/update': marketMock.updateMock,
  'market/uninstall': marketMock.uninstallMock,
  'market/cancelInstall': marketMock.cancelInstallMock,
  'market/getInstallStatus': marketMock.getInstallStatusMock,
})

export function isMockEnabled(): boolean {
  const envMock = import.meta.env.VITE_USE_MOCK
  if (envMock === 'false') return false
  if (envMock === 'true') return true
  return import.meta.env.DEV
}

export function mockCall(method: string, params?: any): Promise<any> {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      const handler = mockHandlers[method]
      if (!handler) {
        const err: any = new Error(`Method not found: ${method}`)
        err.code = -32601
        reject(err)
        return
      }
      try {
        const result = handler(params)
        // ★ 与真实后端 rpcClient.call 行为对齐（client.ts handleResponse）：
        // handler 返回 JSON-RPC error 形状 { error: { code, message } } 时 reject，
        // 而非 resolve error 对象。否则 -32058（不支持的语言）等错误分支在 Mock 下不可达
        // （如 useLspClient ensureLanguageInitialized 的静默降级路径）。
        if (
          result &&
          typeof result === 'object' &&
          result.error &&
          typeof result.error.code === 'number'
        ) {
          const err: any = new Error(result.error.message ?? `Mock RPC error ${result.error.code}`)
          err.code = result.error.code
          err.data = result.error.data
          reject(err)
          return
        }
        resolve(result)

        // ★ 与真实后端行为对齐：workspace/openFolder 和 workspace/load 成功后，
        // 后端会广播 workspace/opened 通知（App.vue 据此注入 ai.setRootPath + refreshSessions）。
        // Mock 不派发该通知会导致 rootPath 为空、AI 会话侧栏无数据。
        if (method === 'workspace/openFolder' || method === 'workspace/load') {
          if (result && result.rootPath) {
            import('./../api/client')
              .then(({ rpcClient }) => {
                rpcClient.dispatchNotification('workspace/opened', { rootPath: result.rootPath })
              })
              .catch((e) => console.error('[Mock] workspace/opened dispatch failed:', e))
          }
        }
      } catch (e) {
        reject(e)
      }
    }, 100 + Math.random() * 200)
  })
}

// ── Mock 通知桥接 ──
// Mock 模式下后端不存在，需模拟 notification 推送。
// 将 Mock 事件回调桥接到 rpcClient.dispatchNotification，走与真实 WebSocket 通知相同的派发路径，
// 使 TerminalView/OutputView/TasksView 等的 onNotification 订阅在 Mock 模式下同样生效。
// 延迟 import 避免与 client.ts 的循环依赖（client.ts 在模块顶部 import 了 isMockEnabled）。

let mockBridgeInitialized = false

export function initMockNotificationBridge(): void {
  if (mockBridgeInitialized) return
  mockBridgeInitialized = true

  // 动态 import rpcClient，避免循环依赖
  import('./../api/client')
    .then(({ rpcClient }) => {
      terminalMock.subscribeMockTerminalData((params) => {
        rpcClient.dispatchNotification('terminal/onData', params)
      })
      taskMock.subscribeMockTaskStatus((params) => {
        rpcClient.dispatchNotification('task/onStatusChanged', params)
      })
      taskMock.subscribeMockTaskOutput((params) => {
        rpcClient.dispatchNotification('task/onOutput', params)
      })
      // 阶段10：DAG 状态桥接
      taskMock.subscribeMockDagStatus((params) => {
        rpcClient.dispatchNotification('task/onDagStatusChanged', params)
      })
      // 阶段11：流程状态/定义变更桥接
      flowMock.subscribeMockFlowStatus((params) => {
        rpcClient.dispatchNotification('flow/onFlowStatusChanged', params)
      })
      // 14B 人通道：input 挂起经 dispatchRequest 走本地方法处理者（ACK {displayed:true}；
      // 未注册 handler（订阅未建立）抛 -32601，delivery 保持 pending 语义）
      flowMock.subscribeMockRequestInput((params) => {
        rpcClient.dispatchRequest('flow/requestInput', params).catch(() => {})
      })
      flowMock.subscribeMockFlowsChanged((params) => {
        rpcClient.dispatchNotification('flow/onFlowsChanged', params)
      })
      // 14E：审批挂起与 input 同构走本地方法处理者（后端 onApprovalRequested
      // 过渡期兼容通知已移除——requestApproval 是唯一人通道投递路径）
      flowMock.subscribeMockApprovalRequested((params) => {
        rpcClient.dispatchRequest('flow/requestApproval', params).catch(() => {})
      })
      // 阶段9：测试事件桥接（runStarted/caseFinished/output/runFinished → test/* 通知）
      testMock.subscribeMockTestNotification(({ method, params }) => {
        rpcClient.dispatchNotification(method, params)
      })
      // LSP 通知桥接（阶段5：payload 已携带 languageId/serverName，整体透传）
      lspMock.subscribeMockLspStatus((params) => {
        rpcClient.dispatchNotification('lsp/statusChanged', params)
      })
      lspMock.subscribeMockDiagnostics((params) => {
        rpcClient.dispatchNotification('textDocument/publishDiagnostics', params)
      })
      // 插件管理通知桥接（阶段 8a：start/stop/restart/scan/unload 触发）
      pluginMock.subscribeMockPluginState((params) => {
        rpcClient.dispatchNotification('plugin/stateChanged', params)
      })
      // 市场安装进度桥接（阶段 12B：market/install 剧本触发 → market/onProgress）
      marketMock.subscribeMockMarketProgress((params) => {
        rpcClient.dispatchNotification('market/onProgress', params)
      })
    })
    .catch((e) => {
      console.error('[Mock] 通知桥接初始化失败:', e)
    })
}

