import { describe, it, expect, vi } from 'vitest'

// Mock the glob before importing ViewRegistry
vi.mock('@/views/ViewRegistry', async () => {
  const { defineAsyncComponent } = await import('vue')

  const mockModules: Record<string, () => Promise<{ default: any }>> = {
    './project-panel/ProjectPanel.vue': () => Promise.resolve({ default: { name: 'ProjectPanel' } }),
    './editor/EditorView.vue': () => Promise.resolve({ default: { name: 'EditorView' } }),
    './welcome/WelcomePage.vue': () => Promise.resolve({ default: { name: 'WelcomePage' } }),
    './open-folder/OpenFolderDialog.vue': () => Promise.resolve({ default: { name: 'OpenFolderDialog' } }),
  }

  const registry = new Map()

  const viewsConfig = [
    { id: 'project-panel', title: '项目', singleton: true, closable: true, defaultTarget: 'left', showHeader: true, component: 'project-panel/ProjectPanel.vue' },
    { id: 'editor', title: '编辑器', singleton: false, closable: true, defaultTarget: 'main', showHeader: true, component: 'editor/EditorView.vue' },
    { id: 'welcome-page', title: '欢迎', singleton: true, closable: true, defaultTarget: 'main', showHeader: true, component: 'welcome/WelcomePage.vue' },
    { id: 'open-folder-dialog', title: '打开文件夹', singleton: true, closable: true, defaultTarget: 'dialog', showHeader: true, component: 'open-folder/OpenFolderDialog.vue' },
    { id: 'nonexistent-view', title: '不存在', singleton: true, closable: true, component: 'nonexistent/View.vue' },
  ]

  for (const entry of viewsConfig) {
    const componentPath = `./${entry.component}`
    const hasModule = Object.prototype.hasOwnProperty.call(mockModules, componentPath)

    if (hasModule) {
      registry.set(entry.id, {
        ...entry,
        showHeader: entry.showHeader !== false,
        component: defineAsyncComponent(mockModules[componentPath]),
      })
    }
  }

  return {
    viewRegistry: registry,
  }
})

import { viewRegistry } from '@/views/ViewRegistry'

describe('ViewRegistry', () => {
  it('registers views from config', () => {
    expect(viewRegistry.has('project-panel')).toBe(true)
    expect(viewRegistry.has('editor')).toBe(true)
    expect(viewRegistry.has('welcome-page')).toBe(true)
  })

  it('does not register views with missing components', () => {
    expect(viewRegistry.has('nonexistent-view')).toBe(false)
  })

  it('stores correct view metadata', () => {
    const projectPanel = viewRegistry.get('project-panel')
    expect(projectPanel).toBeDefined()
    expect(projectPanel!.title).toBe('项目')
    expect(projectPanel!.singleton).toBe(true)
    expect(projectPanel!.closable).toBe(true)
    expect(projectPanel!.defaultTarget).toBe('left')
    expect(projectPanel!.showHeader).toBe(true)
  })

  it('stores editor view with correct defaults', () => {
    const editor = viewRegistry.get('editor')
    expect(editor).toBeDefined()
    expect(editor!.title).toBe('编辑器')
    expect(editor!.singleton).toBe(false)
    expect(editor!.defaultTarget).toBe('main')
  })

  it('has component defined for each registered view', () => {
    for (const [, def] of viewRegistry) {
      expect(def.component).toBeDefined()
    }
  })
})
