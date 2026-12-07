// Workspace mock handlers

import { mkdirMock, statMock, writeFileMock } from './fs'

export function openFolderMock(params: { path: string }) {
  return { rootPath: params.path, name: params.path.split('/').pop() || params.path, isOpen: true }
}

// workspace/load：与 openFolder 语义一致（Mock 不真正恢复文档，getOpenDocumentsMock 返回空）
export function loadMock(params: { rootPath: string; restore?: boolean }) {
  return { rootPath: params.rootPath, name: params.rootPath.split('/').pop() || params.rootPath, isOpen: true }
}

// ── 项目模板 mock（P1，设计 §5.1-§5.2）──
// listTemplatesMock 的 name/description/gitInit 对齐后端 #core-workspace 内嵌模板表
// （contributes/project-templates/）——唯一刻意偏差：node-basic 的 gitInit 用 false
// （后端为 true），让「gitInit 跟随模板默认」的 false 分支在 mock 环境可见。
// 空白项目不在返回中——前端固定补「空白项目」卡；createProjectMock 用
// MOCK_TEMPLATE_FILES 内置同名微型模板表落盘（{{name}} 单变量替换）。
export function listTemplatesMock() {
  return {
    templates: [
      { id: 'rust-bin', name: 'Rust 命令行程序', description: 'Cargo 二进制项目：src/main.rs Hello World + .gitignore + README', gitInit: true, openFiles: ['src/main.rs'] },
      { id: 'node-basic', name: 'Node 项目', description: 'package.json + src/index.js 最小 Node 工程', gitInit: false, openFiles: ['src/index.js'] },
    ],
  }
}

// mock 内置微型模板表（仅文本文件；内容做 {{name}} 单变量替换，与后端 §5.2 同口径）
const MOCK_TEMPLATE_FILES: Record<string, Record<string, string>> = {
  'rust-bin': {
    'Cargo.toml': '[package]\nname = "{{name}}"\nversion = "0.1.0"\nedition = "2021"\n',
    'src/main.rs': 'fn main() {\n    println!("Hello, {{name}}!");\n}\n',
    'README.md': '# {{name}}\n',
    '.gitignore': '/target\n',
  },
  'node-basic': {
    'package.json': '{\n  "name": "{{name}}",\n  "version": "0.1.0",\n  "main": "src/index.js"\n}\n',
    'src/index.js': 'console.log("Hello, {{name}}!");\n',
    'README.md': '# {{name}}\n',
    '.gitignore': 'node_modules/\n',
  },
}

// workspace/createProject：名称校验 → mock fs 查重（-32013）→ mkdir 建目录
// （带 templateId 时逐文件落盘，未知模板 -32001）。
// 错误按 mock 抛错惯例直接 throw 并挂 err.code（mockCall catch 原样 reject，形状
// 与 mockCall.spec 的 { code, message } 一致）；rootPath 拼接沿用 parentDir 分隔符风格。
export function createProjectMock(params: { parentDir: string; name: string; gitInit?: boolean; templateId?: string }) {
  const name = (params.name || '').trim()
  if (!name || name.includes('/') || name.includes('\\')) {
    const err: any = new Error(`名称非法: ${params.name}`)
    err.code = -32012
    throw err
  }
  // 未知模板 → -32001（与后端 createProject 未知 templateId 同码）
  const templateFiles = params.templateId ? MOCK_TEMPLATE_FILES[params.templateId] : undefined
  if (params.templateId && !templateFiles) {
    const err: any = new Error(`模板不存在: ${params.templateId}`)
    err.code = -32001
    throw err
  }
  // 分隔符风格：parentDir 含 \ 且无 / 用 \，否则 /（与后端规则一致）
  const sep = params.parentDir.includes('\\') && !params.parentDir.includes('/') ? '\\' : '/'
  const base = params.parentDir.replace(/[\\/]+$/, '')
  const rootPath = base ? `${base}${sep}${name}` : name
  // 查重：statMock 对不存在路径抛 -32010，存在则正常返回
  try {
    statMock({ path: rootPath })
  } catch {
    // 不存在 → 复用 mkdirMock 在 mock fs 中创建目录；带模板时逐文件落盘
    // （mock fs 有 writeFileMock：内容做 {{name}} 替换后写入；文件的父目录
    // 先 mkdirMock 登记，使模板的 src/ 等子目录在项目树可见）
    mkdirMock({ path: rootPath })
    if (templateFiles) {
      const madeDirs = new Set<string>()
      for (const [relPath, content] of Object.entries(templateFiles)) {
        const dir = relPath.includes('/') ? relPath.slice(0, relPath.lastIndexOf('/')) : ''
        if (dir && !madeDirs.has(dir)) {
          mkdirMock({ path: `${rootPath}/${dir}` })
          madeDirs.add(dir)
        }
        writeFileMock({ path: `${rootPath}/${relPath}`, content: content.replace(/\{\{name\}\}/g, name) })
      }
    }
    return { rootPath }
  }
  const err: any = new Error(`文件或目录已存在: ${rootPath}`)
  err.code = -32013
  throw err
}

export function closeMock() {
  return {}
}

export function getInfoMock() {
  return { rootPath: '/mock/project', name: 'mock-project', isOpen: true }
}

export function getRecentMock() {
  return {
    projects: [
      { path: 'home/user/projects/melon-gui', name: 'melon-gui', lastOpened: Date.now() - 3600000 },
      { path: 'home/user/projects/melon-sys', name: 'melon-sys', lastOpened: Date.now() - 86400000 },
      { path: 'projects/web-app', name: 'web-app', lastOpened: Date.now() - 172800000 },
      { path: 'projects/api-server', name: 'api-server', lastOpened: Date.now() - 259200000 },
    ],
  }
}

export function documentOpenedMock(params: any) {
  return { documentId: `doc-${params.path}` }
}

export function documentChangedMock() {
  return {}
}

export function documentSavedMock() {
  return {}
}

export function documentClosedMock() {
  return {}
}

export function getOpenDocumentsMock() {
  return { documents: [] }
}
