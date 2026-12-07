// entity/list Mock 处理器（阶段 8c）
//
// Mock 实体：host 1（#host）+ 内部 3（#core-config/#core-user/#core-info，自 mock/plugin.ts 迁入；
// #core-info 为权限体系 §5.2 信息面门面）
// + 外部插件（复用 mock/plugin.ts 的实时状态，含 scan/unload 联动）
// + client 1（当前用户，client-ws）。
//
// 注：mock 按 method 分发不看 target（mock/index.ts mockCall），故前端 retarget
// #core-info 后 entity/list、plugin/listInstalled 仍命中既有 handler，无需重复注册。

import type { EntityInfo } from '@/api/entity'
import { listInstalledMock } from './plugin'

/** 内部插件 Mock 实体（8c 自 mock/plugin.ts 迁入，listInstalled 收窄后归 entity/list） */
export const internalEntities: EntityInfo[] = [
  {
    id: '#core-info',
    type: 'internal',
    state: 'Running',
    name: 'Info 信息面门面',
    version: '0.1.0',
    description: '信息面门面（权限体系 §5.2）：health/ping 自答；entity/list、plugin/list* 转发 #host',
    category: ['core', 'info'],
    attributes: {},
    provides: { requests: [
      { method: 'health/ping', description: '健康检查（自答 pong）' },
      { method: 'initialize', description: '握手初始化' },
      { method: 'entity/list', description: '全实体聚合列举（转发 #host）' },
      { method: 'plugin/listActive', description: '运行中外部插件列举（转发 #host）' },
      { method: 'plugin/listInstalled', description: '已安装外部插件列举（转发 #host）' },
    ], notifications: [] },
    requires: [],
    dependencies: [],
    enabled: true,
  },
  {
    id: '#core-config',
    type: 'internal',
    state: 'Running',
    name: 'Config 配置中心',
    version: '0.1.0',
    description: '配置键值存储（shared/private scope）',
    category: ['core', 'config'],
    attributes: {},
    provides: { requests: [
      { method: 'config/get', description: '读取配置 section' },
      { method: 'config/set', description: '写入配置 section' },
      { method: 'config/delete', description: '删除配置 section' },
      { method: 'config/list', description: '列出配置 section' },
    ], notifications: [] },
    requires: [],
    dependencies: [],
    enabled: true,
  },
  {
    id: '#core-user',
    type: 'internal',
    state: 'Running',
    name: 'User 用户管理',
    version: '0.1.0',
    description: '用户认证与管理',
    category: ['core', 'user'],
    attributes: {},
    provides: { requests: [
      { method: 'user/authenticate', description: '口令认证' },
      { method: 'user/list', description: '用户列表' },
    ], notifications: [] },
    requires: [{ target: '#core-config', methods: ['config/get'] }],
    dependencies: ['#core-config'],
    enabled: true,
  },
]

const hostEntity: EntityInfo = {
  id: '#host',
  type: 'host',
  state: 'Running',
  name: 'Melon Host',
  version: '0.1.0',
  description: '系统宿主：插件/客户端管理、广播、系统级 RPC',
  category: ['core', 'host'],
  attributes: {},
  provides: { requests: [
    { method: 'health/ping' },
    { method: 'plugin/listInstalled' },
    { method: 'plugin/listActive' },
    { method: 'entity/list' },
    { method: 'client/list' },
    { method: 'system/shutdown', description: '系统关停（TODO：接入全局关闭信号）' },
  ], notifications: [] },
  requires: [],
}

export function entityListMock(): EntityInfo[] {
  // 外部插件实时状态：复用 mock/plugin.ts 仓库（scan/unload/stateChanged 联动）
  const pluginEntities: EntityInfo[] = listInstalledMock().map((p) => ({
    id: p.id,
    type: p.type,
    state: p.state,
    name: p.name,
    version: p.version,
    description: p.description,
    category: p.category,
    attributes: p.attributes,
    provides: p.provides,
    requires: p.requires,
    ui: p.ui,
    config: { executable: 'mock://plugin' },
    baseDir: 'mock://plugins-root',
    dependencies: [],
    enabled: p.enabled,
  }))
  const client: EntityInfo = {
    id: 'mock-user',
    type: 'client-ws',
    state: 'Running',
    name: 'mock-user',
    version: '0.1.0',
    description: 'Mock WebSocket 客户端',
    category: ['user'],
    attributes: {},
    provides: { requests: [], notifications: [] },
    requires: [],
    config: {},
  }
  return [hostEntity, ...internalEntities, ...pluginEntities, client]
}
