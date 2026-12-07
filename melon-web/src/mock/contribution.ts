// 贡献点统一管理面板 mock（#core-info → #host 三面 + 根源开关写面）：
// info/extensionPoints（五扩展点发现声明制）/ info/contributions（供给——
// 供给层滤除被关条目，照 orchestrator filter_disabled_entries 语义）/
// info/contributionSwitches（禁用清单）/ info/contributionSetEnabled（写面，
// 同步错误形状保持 {error:{code,message}}——mock 错误检查只对同步返回生效）。

const extensionPoints = [
  { extensionPoint: 'tools', owner: '#water-tools' },
  { extensionPoint: 'agents', owner: '#water-agent' },
  { extensionPoint: 'presets', owner: '#water-context' },
  { extensionPoint: 'skills', owner: '#water-skills' },
  { extensionPoint: 'flow-node-types', owner: '#core-flow' },
  { extensionPoint: 'docs', owner: '#melon-help' },
]

const tool = (name: string, description: string, risk: string) =>
  JSON.stringify({ name, description, parametersSchema: { type: 'object' }, risk: { level: risk, refineable: false }, version: '0.1.0' })

/** 种子供给（contributor → ext → 条目）；state 全 Running（Stopped 形态后端有滤除语义）。
 *  树形条目（docs/skills）以 files 供给（与 v1.1 wire 形态一致）；单文件条目 content。 */
type MockEntry = { id: string; content: string; files?: { path: string; content: string }[] }
const supplies: Record<string, Record<string, MockEntry[]>> = {
  tools: {
    '#water-tools': [
      { id: 'read', content: tool('read', '读取文件内容', 'a') },
      { id: 'bash', content: tool('bash', '执行 shell 命令', 'b') },
    ],
    '#water-memory': [
      { id: 'memory_save', content: tool('memory_save', '保存记忆条目', 'b') },
    ],
  },
  agents: {
    '#water-agent': [
      { id: 'code', content: JSON.stringify({ name: 'code', kind: 'json', visibility: 'session', description: '主编码 agent' }) },
      { id: 'explore', content: JSON.stringify({ name: 'explore', kind: 'json', visibility: 'spawned', description: '探索子代理' }) },
    ],
  },
  presets: {
    '#water-agent': [
      { id: 'code', content: JSON.stringify({ name: 'code', description: '默认装配', assembly: { sections: { skills: true } } }) },
    ],
  },
  skills: {
    '#water-skills': [
      { id: 'explore-codebase', content: '---\nname: explore-codebase\ndescription: 代码库探索\n---\n# 探索技能正文' },
    ],
  },
  'flow-node-types': {
    '#core-flow': [
      { id: 'process', content: JSON.stringify({ type: 'process', label: '命令步骤' }) },
    ],
  },
  docs: {
    '#melon-help': [
      {
        id: '01-overview',
        content: '',
        files: [
          {
            path: 'chapter.md',
            content: '# Melon Work 总览与快速开始\n\nmock 章节：真实内容随 #melon-help 插件供给。\n\n## 架构一分钟\n\n前端 / 后端 / 外部插件三段式。\n\n## 快速启动\n\n后端 `--config config/melon-sys.toml --ws 127.0.0.1:9001`；前端 `npm run dev`。\n',
          },
        ],
      },
      {
        id: '03-external-plugin',
        content: '',
        files: [
          {
            path: 'chapter.md',
            content: '# 后端外部插件开发\n\nmock 章节：三型（stdio/tcp/static）选型与 manifest 全字段见真实文档。\n\n## 三种类型怎么选\n\n| 类型 | 有无进程 |\n|------|----------|\n| plugin-stdio | 宿主子进程 |\n| plugin-tcp | TCP |\n| plugin-static | 无进程 |\n',
          },
        ],
      },
    ],
  },
}

/** 根源开关禁用键集（"contributor|ext|id"——与后端 contribution_switch_key 同构） */
const disabled = new Set<string>()

const key = (contributor: string, ext: string, id: string) => `${contributor}|${ext}|${id}`

export const extensionPointsMock = () => ({ extensionPoints })

export const contributionsMock = (params: any) => {
  const ext = params?.extensionPoint ?? ''
  if (!/^[a-z0-9-]+$/.test(ext)) {
    return { error: { code: -32602, message: 'invalid parameter: extensionPoint' } }
  }
  const byContributor = supplies[ext] ?? {}
  const contributions = Object.entries(byContributor)
    .map(([contributor, entries]) => ({
      contributor,
      state: 'Running',
      entries: entries.filter((e) => !disabled.has(key(contributor, ext, e.id))),
    }))
    .filter((c) => c.entries.length > 0)
  return { contributions }
}

export const contributionSwitchesMock = () => ({
  disabled: [...disabled].map((k) => {
    const [contributor, extensionPoint, id] = k.split('|')
    return { contributor, extensionPoint, id }
  }),
})

export const contributionSetEnabledMock = (params: any) => {
  const { contributor, extensionPoint, id, enabled } = params ?? {}
  if (typeof contributor !== 'string' || !contributor.startsWith('#')) {
    return { error: { code: -32602, message: 'contributor 须为实体 ID（# 前缀）' } }
  }
  if (typeof extensionPoint !== 'string' || !/^[a-z0-9-]+$/.test(extensionPoint)) {
    return { error: { code: -32602, message: 'extensionPoint 非法' } }
  }
  if (typeof id !== 'string' || id === '') {
    return { error: { code: -32602, message: 'id 不能为空' } }
  }
  const k = key(contributor, extensionPoint, id)
  if (enabled === true) disabled.delete(k)
  else if (enabled === false) disabled.add(k)
  return { enabled: !disabled.has(k) }
}

/** 种子禁用一条（面板可见"已禁用"态与恢复路径） */
disabled.add(key('#water-memory', 'tools', 'memory_save'))
