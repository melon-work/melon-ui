import { rpcClient } from './client'
import { handleRpcError } from './error-handler'

function snakeToCamelCase<T extends Record<string, any>>(obj: T): any {
  const result: Record<string, any> = {}
  for (const [key, value] of Object.entries(obj)) {
    const camelKey = key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase())
    result[camelKey] = value
  }
  return result
}

/** 项目模板信息（设计 §5.1）：workspace/listTemplates 返回条目。
 *  空白项目不在后端返回中——前端固定补「空白项目」卡（§5.3）。 */
export interface ProjectTemplateInfo {
  id: string
  name: string
  description: string
  gitInit?: boolean
  /** P1 透传保留但前端不自动打开（设计 §5.4 / §7 #19） */
  openFiles?: string[]
}

export const workspaceApi = {
  openFolder: async (path: string): Promise<{ rootPath: string; name: string; isOpen: boolean }> => {
    try {
      const result = await rpcClient.call('#core-workspace', 'workspace/openFolder', { path })
      return snakeToCamelCase(result)
    } catch (err: any) {
      handleRpcError('workspace/openFolder', err.code, err.message)
      throw err
    }
  },

  /** 新建项目目录（设计 §3.2）：父目录下创建 name 目录，gitInit 时初始化 Git 仓库。
   *  不自动打开工作区（切换与否是前端会话决策）。后端已切换/抛错时错误对象保留
   *  数字 RPC code（client.ts handleResponse 已挂 err.code）：
   *  -32012 名称非法、-32001 父目录不存在/-32001 未知模板、-32013 目录已存在。
   *  templateId（P1）：空白项目不传（undefined 字段序列化时被丢弃）。 */
  createProject: async (p: { parentDir: string; name: string; gitInit?: boolean; templateId?: string }): Promise<{ rootPath: string }> => {
    try {
      return await rpcClient.call('#core-workspace', 'workspace/createProject', p)
    } catch (err: any) {
      handleRpcError('workspace/createProject', err.code, err.message)
      throw err
    }
  },

  /** 列出可用项目模板（P1，设计 §5.1）：空白项目不在返回中——前端固定补首卡。
   *  拉取失败由调用方降级（§5.3：仅空白卡 + 提示行，不阻塞创建）。 */
  listTemplates: async (): Promise<{ templates: ProjectTemplateInfo[] }> => {
    try {
      return await rpcClient.call('#core-workspace', 'workspace/listTemplates', {})
    } catch (err: any) {
      handleRpcError('workspace/listTemplates', err.code, err.message)
      throw err
    }
  },

  /** 加载指定工作区（欢迎页"最近工作区"使用）。
   *  restore=true 时后端从 per-workspace state 恢复该工作区上次打开的文档；
   *  restore=false 时仅打开工作区，不恢复文档（与 openFolder 等价但按 rootPath 加载）。
   *  返回的 WorkspaceInfo 与 openFolder 一致；恢复的文档通过 getOpenDocuments 读取。 */
  load: async (rootPath: string, restore: boolean): Promise<{ rootPath: string; name: string; isOpen: boolean }> => {
    try {
      const result = await rpcClient.call('#core-workspace', 'workspace/load', { rootPath, restore })
      return snakeToCamelCase(result)
    } catch (err: any) {
      handleRpcError('workspace/load', err.code, err.message)
      throw err
    }
  },

  close: async (): Promise<void> => {
    try {
      await rpcClient.call('#core-workspace', 'workspace/close', {})
    } catch (err: any) {
      handleRpcError('workspace/close', err.code, err.message)
      throw err
    }
  },

  getInfo: async (): Promise<{ rootPath: string; name: string; isOpen: boolean } | null> => {
    try {
      const result = await rpcClient.call('#core-workspace', 'workspace/getInfo', {})
      return result ? snakeToCamelCase(result) : null
    } catch (err: any) {
      handleRpcError('workspace/getInfo', err.code, err.message)
      throw err
    }
  },

  getRecent: async (): Promise<{ projects: { path: string; name: string; lastOpened: number }[] }> => {
    try {
      return await rpcClient.call('#core-workspace', 'workspace/getRecent', {})
    } catch (err: any) {
      handleRpcError('workspace/getRecent', err.code, err.message)
      throw err
    }
  },

  /** 从持久化的最近工作区列表中移除指定 rootPath（不影响该工作区本身的运行状态）。 */
  removeRecent: async (rootPath: string): Promise<{ removed: number; projects: { path: string; name: string; lastOpened: number }[] }> => {
    try {
      const result = await rpcClient.call('#core-workspace', 'workspace/removeRecent', { rootPath })
      return snakeToCamelCase(result)
    } catch (err: any) {
      handleRpcError('workspace/removeRecent', err.code, err.message)
      throw err
    }
  },

  documentOpened: async (path: string, language: string, content?: string): Promise<{ documentId: string }> => {
    try {
      return await rpcClient.call('#core-workspace', 'workspace/documentOpened', { path, language, content })
    } catch (err: any) {
      handleRpcError('workspace/documentOpened', err.code, err.message)
      throw err
    }
  },

  documentChanged: async (documentId: string, version: number): Promise<void> => {
    try {
      await rpcClient.call('#core-workspace', 'workspace/documentChanged', { documentId, version })
    } catch (err: any) {
      handleRpcError('workspace/documentChanged', err.code, err.message)
      throw err
    }
  },

  documentSaved: async (documentId: string): Promise<void> => {
    try {
      await rpcClient.call('#core-workspace', 'workspace/documentSaved', { documentId })
    } catch (err: any) {
      handleRpcError('workspace/documentSaved', err.code, err.message)
      throw err
    }
  },

  documentClosed: async (documentId: string): Promise<void> => {
    try {
      await rpcClient.call('#core-workspace', 'workspace/documentClosed', { documentId })
    } catch (err: any) {
      handleRpcError('workspace/documentClosed', err.code, err.message)
      throw err
    }
  },

  documentRenamed: async (documentId: string, newPath: string): Promise<void> => {
    try {
      await rpcClient.call('#core-workspace', 'workspace/documentRenamed', { documentId, newPath })
    } catch (err: any) {
      handleRpcError('workspace/documentRenamed', err.code, err.message)
      throw err
    }
  },

  getOpenDocuments: async (): Promise<{ documents: { documentId: string; path: string; language: string; version: number; isDirty: boolean; openedAt: number }[] }> => {
    try {
      return await rpcClient.call('#core-workspace', 'workspace/getOpenDocuments', {})
    } catch (err: any) {
      handleRpcError('workspace/getOpenDocuments', err.code, err.message)
      throw err
    }
  },
}
