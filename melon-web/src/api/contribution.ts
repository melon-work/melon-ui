// 贡献点统一管理面板 api（M4 复评拍板 #4——开关面/发现面）：
// 读面经 #core-info 信息面门面转发 #host（contributions/extensionPoints/
// contributionSwitches）；写面（contributionSetEnabled）属管理操作，照
// plugin 生命周期惯例 #host 直达（2026-10-19 审计修正——不走只读门面）。
// 与 melon-protocol entity.rs 的 ExtensionPointOwner/EntityContributions/
// ContributionEntry/ContributionSwitch 镜像（camelCase 契约）。

import { rpcClient } from './client'
import { handleRpcError } from './error-handler'

const INFO = '#core-info'
/** 管理写面直达宿主（同 api/plugin.ts 生命周期操作约定） */
const HOST = '#host'

export interface ExtensionPointOwner { extensionPoint: string; owner: string }

/** 树形条目内单文件（v1.1 skills 形态）；单文件条目不含 files */
export interface ContributionFile { path: string; content: string }

export interface ContributionEntry { id: string; content: string; files?: ContributionFile[] }

export interface EntityContributions {
  contributor: string
  state: string
  entries: ContributionEntry[]
}

/** 根源开关禁用清单条目（被关条目在 contributions 供给中不可见） */
export interface ContributionSwitch {
  contributor: string
  extensionPoint: string
  id: string
}

async function call<T>(method: string, params: any = {}): Promise<T> {
  try {
    return (await rpcClient.call(INFO, method, params)) as T
  } catch (err: any) {
    handleRpcError(method, err.code, err.message)
    throw err
  }
}

export const contributionApi = {
  /** 扩展点发现枚举面（owner=manifest 声明载体自证） */
  extensionPoints: (): Promise<{ extensionPoints: ExtensionPointOwner[] }> =>
    call('info/extensionPoints'),

  /** 按 extensionPoint 供给贡献条目（供给层已滤除被关条目） */
  contributions: (extensionPoint: string): Promise<{ contributions: EntityContributions[] }> =>
    call('info/contributions', { extensionPoint }),

  /** 根源开关禁用清单（面板凭此展示关闭态与恢复入口） */
  switches: (): Promise<{ disabled: ContributionSwitch[] }> =>
    call('info/contributionSwitches'),

  /** 框架根源开关：供给层条目级关闭/恢复（关=不进聚合=下游不可见；
   *  #host 直达——管理写面不走 #core-info 只读门面） */
  setEnabled: (
    contributor: string,
    extensionPoint: string,
    id: string,
    enabled: boolean,
  ): Promise<{ enabled: boolean }> => {
    const params = { contributor, extensionPoint, id, enabled }
    return rpcClient.call(HOST, 'info/contributionSetEnabled', params) as Promise<{ enabled: boolean }>
  },
}
