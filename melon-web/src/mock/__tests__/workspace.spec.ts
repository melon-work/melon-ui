// createProjectMock：名称校验（-32012）、mock fs 查重（-32013）、成功创建并登记目录、
// templateId 分支（模板逐文件落盘 {{name}} 替换 / 未知模板 -32001）与 listTemplatesMock 注册
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mockCall } from '@/mock'
import { rmMock, readFileMock, statMock } from '../fs'

vi.mock('@/api/client', () => ({
  rpcClient: {
    call: vi.fn(),
    onNotification: vi.fn(() => vi.fn()),
    dispatchNotification: vi.fn(),
  },
}))

const PARENT = 'home/user/projects'

describe('createProjectMock（workspace/createProject）', () => {
  beforeEach(() => {
    // 隔离：清掉本组创建的目录与模板文件（mock fs 为模块级共享；rmMock 非递归，逐条删）
    const paths = [
      `${PARENT}/fresh-app`, 'D:\\projects\\fresh-app',
      `${PARENT}/tpl-app`, `${PARENT}/tpl-app/src`,
      `${PARENT}/tpl-app/Cargo.toml`, `${PARENT}/tpl-app/src/main.rs`,
      `${PARENT}/tpl-app/README.md`, `${PARENT}/tpl-app/.gitignore`,
      `${PARENT}/node-app`, `${PARENT}/node-app/src`,
      `${PARENT}/node-app/package.json`, `${PARENT}/node-app/src/index.js`,
      `${PARENT}/node-app/README.md`, `${PARENT}/node-app/.gitignore`,
    ]
    for (const p of paths) {
      try { rmMock({ path: p }) } catch { /* 不存在即无需清理 */ }
    }
  })

  it('名称非法（空 / 含 \\ 或 /）reject -32012', async () => {
    await expect(mockCall('workspace/createProject', { parentDir: PARENT, name: '' }))
      .rejects.toMatchObject({ code: -32012 })
    await expect(mockCall('workspace/createProject', { parentDir: PARENT, name: 'a/b' }))
      .rejects.toMatchObject({ code: -32012 })
    await expect(mockCall('workspace/createProject', { parentDir: PARENT, name: 'a\\b' }))
      .rejects.toMatchObject({ code: -32012 })
  })

  it('目标已存在于 mock fs 时 reject -32013（melon-gui 已在 mock 目录树中）', async () => {
    await expect(mockCall('workspace/createProject', { parentDir: PARENT, name: 'melon-gui' }))
      .rejects.toMatchObject({ code: -32013 })
  })

  it('成功创建：返回拼接 rootPath 并在 mock fs 中登记目录', async () => {
    await expect(mockCall('workspace/createProject', { parentDir: PARENT, name: 'fresh-app', gitInit: true }))
      .resolves.toEqual({ rootPath: `${PARENT}/fresh-app` })
    // 二次创建同一路径 → 已存在
    await expect(mockCall('workspace/createProject', { parentDir: PARENT, name: 'fresh-app' }))
      .rejects.toMatchObject({ code: -32013 })
  })

  it('rootPath 拼接沿用 parentDir 的反斜杠风格', async () => {
    // 输入 D:\projects（含 \ 且无 /）→ 用 \ 拼接出 D:\projects\fresh-app（与后端规则一致）
    await expect(mockCall('workspace/createProject', { parentDir: 'D:\\projects', name: 'fresh-app' }))
      .resolves.toEqual({ rootPath: 'D:\\projects\\fresh-app' })
  })

  it('带 templateId（rust-bin）：查重照旧，模板文件逐个落盘且 {{name}} 替换为项目名', async () => {
    await expect(mockCall('workspace/createProject', {
      parentDir: PARENT, name: 'tpl-app', gitInit: true, templateId: 'rust-bin',
    })).resolves.toEqual({ rootPath: `${PARENT}/tpl-app` })

    // 四个模板文件均落盘（mock fs 的 writeFileMock 写入，readFileMock 可读回）
    expect(readFileMock({ path: `${PARENT}/tpl-app/Cargo.toml` }).content).toContain('name = "tpl-app"')
    expect(readFileMock({ path: `${PARENT}/tpl-app/src/main.rs` }).content).toContain('Hello, tpl-app!')
    expect(readFileMock({ path: `${PARENT}/tpl-app/README.md` }).content).toContain('# tpl-app')
    expect(readFileMock({ path: `${PARENT}/tpl-app/.gitignore` }).content).toContain('/target')
    // src 父目录经 mkdirMock 登记（目录树可导航；writeFileMock 不登记文件条目——
    // mock fs 既有行为，真实后端文件会出现在目录树，此处以可读回为准）
    await expect(mockCall('fs/readDir', { path: `${PARENT}/tpl-app/src` })).resolves.toEqual({ entries: [] })

    // 二次创建同一路径 → 已存在（查重逻辑不受 templateId 影响）
    await expect(mockCall('workspace/createProject', {
      parentDir: PARENT, name: 'tpl-app', templateId: 'rust-bin',
    })).rejects.toMatchObject({ code: -32013 })
  })

  it('带 templateId（node-basic）：package.json + src/index.js 落盘', async () => {
    await expect(mockCall('workspace/createProject', {
      parentDir: PARENT, name: 'node-app', templateId: 'node-basic',
    })).resolves.toEqual({ rootPath: `${PARENT}/node-app` })

    expect(readFileMock({ path: `${PARENT}/node-app/package.json` }).content).toContain('"name": "node-app"')
    expect(readFileMock({ path: `${PARENT}/node-app/src/index.js` }).content).toContain('Hello, node-app!')
  })

  it('未知 templateId：reject -32001 且不建目录', async () => {
    await expect(mockCall('workspace/createProject', {
      parentDir: PARENT, name: 'ghost-app', templateId: 'ghost-tpl',
    })).rejects.toMatchObject({ code: -32001 })

    expect(() => statMock({ path: `${PARENT}/ghost-app` })).toThrow()
  })
})

describe('listTemplatesMock（workspace/listTemplates）', () => {
  it('已注册：返回 rust-bin / node-basic 两条（空白项目不在返回中，前端固定补）', async () => {
    const r = await mockCall('workspace/listTemplates', {})
    expect(r.templates.map((t: any) => t.id)).toEqual(['rust-bin', 'node-basic'])
    for (const t of r.templates) {
      expect(t.name).toBeTruthy()
      expect(t.description).toBeTruthy()
    }
  })
})
