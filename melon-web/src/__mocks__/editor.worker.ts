// Mock for 'monaco-editor/esm/vs/editor/editor.worker?worker'
// 测试环境（jsdom）不创建真实 Web Worker；setupMonaco 在单测中不会被调用，
// 本模块仅需可被解析与构造，避免 vitest 的 monaco-editor 别名改写 ?worker 路径时报错。
export default class MockEditorWorker {
  onmessage: ((ev: any) => void) | null = null
  onerror: ((ev: any) => void) | null = null
  postMessage(_msg: any): void {}
  terminate(): void {}
  addEventListener(_type: string, _listener: any): void {}
  removeEventListener(_type: string, _listener: any): void {}
  dispatchEvent(_event: any): boolean {
    return true
  }
}
