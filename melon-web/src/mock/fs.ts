// File system mock handlers

const mockFileSystem = new Map<string, string>([
  ['src/main.rs', `fn main() {
    println!("Hello, Melon Web!");
}`],
  ['src/lib.rs', 'pub mod workspace;\npub mod editor;\npub mod theme;'],
  ['src/app.rs', `use egui::Context;

pub struct MelonApp {
    pub workspace: Workspace,
    pub editor: CodeEditor,
}`],
  ['src/config.json', '{"theme": "dark"}'],
  ['src/styles.css', 'body { margin: 0; }'],
  ['src/index.html', `<!DOCTYPE html>
<html lang="zh">
<head>
<meta charset="utf-8">
<style>
  body { font-family: system-ui, sans-serif; padding: 32px; background: #0d1117; color: #e6edf3; }
  h1 { color: #58a6ff; }
  .card { background: #161b22; border: 1px solid #30363d; border-radius: 8px; padding: 16px 20px; margin-top: 16px; }
  button { background: #238636; color: #fff; border: none; padding: 8px 16px; border-radius: 6px; cursor: pointer; }
  #counter { color: #f0c674; font-weight: 700; font-size: 20px; }
</style>
</head>
<body>
  <h1>HTML 预览演示</h1>
  <p>这是一个自包含的 HTML 文件，内联了 CSS 与脚本。</p>
  <div class="card">
    <p>点击次数：<span id="counter">0</span></p>
    <button onclick="inc()">点我 +1</button>
  </div>
  <script>
    let n = 0;
    function inc() { n++; document.getElementById('counter').textContent = n; }
  </script>
</body>
</html>`],
  ['src/app.js', 'console.log("app")'],
  ['src/app.ts', 'console.log("app")'],
  ['assets/logo.png', ''],
  ['assets/icon.svg', ''],
  ['tests/integration_test.rs', `#[test]
fn test_basic() {
    assert_eq!(2 + 2, 4);
}`],
  ['Cargo.toml', `[package]
name = "melon-web"
version = "0.1.0"
edition = "2021"

[dependencies]
egui = "0.24"`],
  ['README.md', '# Melon Web\n\nA modern web-based IDE.'],
  ['config.yml', 'port: 8080'],
])

const baseModified = Date.now() - 7 * 86400000

function f(name: string, path: string) {
  const content = mockFileSystem.get(path)
  return {
    name,
    isDirectory: false,
    size: content ? content.length : Math.floor(Math.random() * 3000) + 50,
    modified: baseModified + Math.floor(Math.random() * 5 * 86400000),
  }
}

function d(name: string) {
  return { name, isDirectory: true }
}

const mockDirStructure = new Map<string, { name: string; isDirectory: boolean; size?: number; modified?: number }[]>([
  ['.', [
    d('src'),
    d('tests'),
    d('assets'),
    d('projects'),
    d('home'),
    d('etc'),
    f('Cargo.toml', 'Cargo.toml'),
    f('README.md', 'README.md'),
    f('config.yml', 'config.yml'),
  ]],
  ['src', [
    f('main.rs', 'src/main.rs'),
    f('lib.rs', 'src/lib.rs'),
    f('app.rs', 'src/app.rs'),
    f('config.json', 'src/config.json'),
    f('styles.css', 'src/styles.css'),
    f('index.html', 'src/index.html'),
    f('app.js', 'src/app.js'),
    f('app.ts', 'src/app.ts'),
  ]],
  ['tests', [
    f('integration_test.rs', 'tests/integration_test.rs'),
  ]],
  ['assets', [
    f('logo.png', 'assets/logo.png'),
    f('icon.svg', 'assets/icon.svg'),
  ]],
  ['projects', [
    d('web-app'),
    d('api-server'),
    d('docs'),
  ]],
  ['projects/web-app', [
    d('src'),
    d('public'),
    { name: 'package.json', isDirectory: false, size: 482, modified: baseModified + 43200000 },
    { name: 'README.md', isDirectory: false, size: 128, modified: baseModified + 86400000 },
  ]],
  ['projects/web-app/src', [
    { name: 'App.vue', isDirectory: false, size: 2150, modified: baseModified + 172800000 },
    { name: 'main.ts', isDirectory: false, size: 312, modified: baseModified + 129600000 },
    d('components'),
  ]],
  ['projects/web-app/src/components', [
    { name: 'HelloWorld.vue', isDirectory: false, size: 890, modified: baseModified + 201600000 },
    { name: 'Navbar.vue', isDirectory: false, size: 654, modified: baseModified + 259200000 },
  ]],
  ['projects/web-app/public', [
    { name: 'index.html', isDirectory: false, size: 356, modified: baseModified + 345600000 },
    { name: 'favicon.ico', isDirectory: false, size: 15406, modified: baseModified + 432000000 },
  ]],
  ['projects/api-server', [
    d('src'),
    { name: 'Cargo.toml', isDirectory: false, size: 210, modified: baseModified + 518400000 },
    { name: 'README.md', isDirectory: false, size: 95, modified: baseModified + 604800000 },
  ]],
  ['projects/api-server/src', [
    { name: 'main.rs', isDirectory: false, size: 1780, modified: baseModified + 691200000 },
    { name: 'routes.rs', isDirectory: false, size: 2340, modified: baseModified + 777600000 },
    { name: 'models.rs', isDirectory: false, size: 1560, modified: baseModified + 864000000 },
  ]],
  ['projects/docs', [
    { name: 'README.md', isDirectory: false, size: 420, modified: baseModified + 950400000 },
    { name: 'guide.md', isDirectory: false, size: 3800, modified: baseModified + 1036800000 },
    { name: 'api.md', isDirectory: false, size: 5600, modified: baseModified + 1123200000 },
  ]],
  ['home', [
    d('user'),
  ]],
  ['home/user', [
    d('projects'),
    d('documents'),
    d('downloads'),
  ]],
  ['home/user/projects', [
    d('melon-gui'),
    d('melon-sys'),
    d('playground'),
  ]],
  ['home/user/projects/melon-gui', [
    d('src'),
    d('docs'),
    { name: 'Cargo.toml', isDirectory: false, size: 180, modified: baseModified + 1209600000 },
    { name: 'README.md', isDirectory: false, size: 110, modified: baseModified + 1296000000 },
  ]],
  ['home/user/projects/melon-sys', [
    d('src'),
    { name: 'Cargo.toml', isDirectory: false, size: 195, modified: baseModified + 1382400000 },
    { name: 'README.md', isDirectory: false, size: 105, modified: baseModified + 1468800000 },
  ]],
  ['home/user/projects/playground', [
    { name: 'test.rs', isDirectory: false, size: 240, modified: baseModified + 1555200000 },
    { name: 'scratch.md', isDirectory: false, size: 88, modified: baseModified + 1641600000 },
  ]],
  ['home/user/documents', [
    { name: 'resume.md', isDirectory: false, size: 2100, modified: baseModified + 1728000000 },
    { name: 'notes.txt', isDirectory: false, size: 560, modified: baseModified + 1814400000 },
  ]],
  ['home/user/downloads', [
    { name: 'archive.zip', isDirectory: false, size: 1048576, modified: baseModified + 1900800000 },
  ]],
  ['etc', [
    d('config'),
    d('nginx'),
  ]],
  ['etc/config', [
    { name: 'app.conf', isDirectory: false, size: 320, modified: baseModified + 1987200000 },
    { name: 'database.conf', isDirectory: false, size: 480, modified: baseModified + 2073600000 },
  ]],
  ['etc/nginx', [
    { name: 'nginx.conf', isDirectory: false, size: 1200, modified: baseModified + 2160000000 },
    d('sites'),
  ]],
  ['etc/nginx/sites', [
    { name: 'default.conf', isDirectory: false, size: 640, modified: baseModified + 2246400000 },
  ]],
])

const mockWatchCallbacks = new Set<(event: any) => void>()

const mockFileEncoding = new Map<string, string>()

export function emitMockWatchEvent(events: any[]) {
  for (const cb of mockWatchCallbacks) {
    cb({ events })
  }
}

// 归一化路径：workspace/getInfoMock 默认工作区根为 /mock/project，
// 但 mockFileSystem/mockDirStructure 用相对路径（.、src、src/index.html）作 key。
// 将 /mock/project 前缀剥掉，使默认工作区在 mock 模式下可正常读取。
function normalizePath(path: string): string {
  if (path === '/mock/project') return '.'
  if (path.startsWith('/mock/project/')) return path.slice('/mock/project/'.length)
  return path
}

export function readFileMock(params: { path: string; encoding?: string }) {
  const path = normalizePath(params.path)
  const content = mockFileSystem.get(path)
  if (content === undefined) {
    const err: any = new Error(`文件不存在: ${params.path}`)
    err.code = -32002
    throw err
  }
  const encoding = params.encoding || mockFileEncoding.get(path) || 'utf-8'
  mockFileEncoding.set(path, encoding)
  return { content, encoding, hadReplacements: false, size: content.length }
}

export function readDirMock(params: { path: string }) {
  const path = normalizePath(params.path)
  const entries = mockDirStructure.get(path)
  if (entries === undefined) {
    const err: any = new Error(`目录不存在: ${params.path}`)
    err.code = -32003
    throw err
  }
  return { entries }
}

export function writeFileMock(params: { path: string; content: string; createIfNotExists?: boolean; encoding?: string }) {
  const path = normalizePath(params.path)
  const existed = mockFileSystem.has(path)
  mockFileSystem.set(path, params.content)
  if (params.encoding) mockFileEncoding.set(path, params.encoding)
  emitMockWatchEvent([{ kind: existed ? 'modify' : 'create', path }])
  return { size: params.content.length, encoding: params.encoding || mockFileEncoding.get(path) || 'utf-8' }
}

export function mkdirMock(params: { path: string; recursive?: boolean }) {
  mockDirStructure.set(params.path, [])

  // Add the new directory to its parent's entry list
  const parts = params.path.split('/')
  parts.pop()
  const parentPath = parts.length > 0 ? parts.join('/') : '.'
  const dirName = params.path.split('/').pop() || params.path

  const parentEntries = mockDirStructure.get(parentPath)
  if (parentEntries) {
    const exists = parentEntries.some((e) => e.name === dirName)
    if (!exists) {
      parentEntries.push({ name: dirName, isDirectory: true })
    }
  }

  emitMockWatchEvent([{ kind: 'create', path: params.path }])
  return {}
}

export function rmMock(params: { path: string; recursive?: boolean }) {
  mockFileSystem.delete(params.path)
  mockDirStructure.delete(params.path)
  emitMockWatchEvent([{ kind: 'delete', path: params.path }])
  return {}
}

export function renameMock(params: { oldPath: string; newPath: string }) {
  const content = mockFileSystem.get(params.oldPath)
  if (content !== undefined) {
    mockFileSystem.delete(params.oldPath)
    mockFileSystem.set(params.newPath, content)
  }
  const entries = mockDirStructure.get(params.oldPath)
  if (entries !== undefined) {
    mockDirStructure.delete(params.oldPath)
    mockDirStructure.set(params.newPath, entries)
  }
  emitMockWatchEvent([{ kind: 'rename', path: params.oldPath, new_path: params.newPath }])
  return {}
}

export function copyMock(params: { src: string; dest: string }) {
  const content = mockFileSystem.get(params.src)
  if (content !== undefined) {
    mockFileSystem.set(params.dest, content)
    emitMockWatchEvent([{ kind: 'create', path: params.dest }])
  }
  return {}
}

export function writeFileBase64Mock(params: { path: string; content: string; overwrite?: boolean }) {
  const path = normalizePath(params.path)
  const existed = mockFileSystem.has(path)
  if (existed && params.overwrite === false) {
    const err: any = new Error(`文件或目录已存在: ${params.path}`)
    err.code = -32013
    throw err
  }
  // 解码 Base64 得到字节数，mock 下用占位字符串存放（mock 不还原二进制内容）
  let size = 0
  try {
    size = atob(params.content).length
  } catch {
    size = params.content.length
  }
  mockFileSystem.set(path, '<binary-upload>')
  // 登记到目录结构，使树能显示该文件
  const parts = path.split('/')
  const name = parts.pop() || path
  const parentPath = parts.length > 0 ? parts.join('/') : '.'
  const parentEntries = mockDirStructure.get(parentPath)
  if (parentEntries) {
    const exists = parentEntries.some((e) => e.name === name)
    if (!exists) {
      parentEntries.push({ name, isDirectory: false, size, modified: Date.now() })
    }
  }
  emitMockWatchEvent([{ kind: existed ? 'modify' : 'create', path }])
  return { size }
}

export function statMock(params: { path: string }) {
  const path = normalizePath(params.path)
  if (mockFileSystem.has(path)) {
    const content = mockFileSystem.get(path)!
    return {
      name: params.path.split('/').pop() || params.path,
      is_directory: false,
      size: content.length,
      modified: Date.now(),
      created: Date.now(),
      permissions: 'readwrite',
    }
  }
  if (mockDirStructure.has(path)) {
    return {
      name: params.path.split('/').pop() || params.path,
      is_directory: true,
      size: 0,
      modified: Date.now(),
      created: Date.now(),
      permissions: 'readwrite',
    }
  }
  const err: any = new Error(`路径不存在: ${params.path}`)
  err.code = -32010
  throw err
}

export function watchMock(_params: { paths: string[]; recursive?: boolean }) {
  const watchId = `watch-${Date.now()}`
  return { watchId }
}

export function unwatchMock(_params: { watchId: string }) {
  return {}
}

export function getHomeDirMock() {
  return { path: '.' }
}

export function getCwdMock() {
  return { path: '.' }
}

export function getPlatformMock() {
  const isWin = typeof navigator !== 'undefined' && navigator.platform.startsWith('Win')
  return { platform: isWin ? 'windows' : 'linux' }
}

export function getDrivesMock() {
  return { drives: ['C:', 'D:', 'E:'] }
}

export function subscribeMockWorkspaceWatch(callback: (event: any) => void) {
  mockWatchCallbacks.add(callback)
}
