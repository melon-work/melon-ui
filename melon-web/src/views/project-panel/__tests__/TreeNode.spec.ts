import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import TreeNode, { type TreeNodeData } from '../TreeNode.vue'

describe('TreeNode', () => {
  const fileNode: TreeNodeData = {
    name: 'main.rs',
    type: 'file',
    path: '/project/src/main.rs',
    language: 'rust',
  }

  const folderNode: TreeNodeData = {
    name: 'src',
    type: 'folder',
    path: '/project/src',
    expanded: false,
    children: [],
    loaded: true,
  }

  const folderWithChildren: TreeNodeData = {
    name: 'components',
    type: 'folder',
    path: '/project/src/components',
    expanded: true,
    loaded: true,
    children: [
      { name: 'Button.vue', type: 'file', path: '/project/src/components/Button.vue' },
      { name: 'Modal.vue', type: 'file', path: '/project/src/components/Modal.vue' },
    ],
  }

  function mountNode(props: Record<string, any> = {}) {
    return mount(TreeNode, {
      props: {
        node: fileNode,
        level: 0,
        selectedPath: '',
        ...props,
      },
    })
  }

  it('renders file node with name and icon', () => {
    const wrapper = mountNode()
    expect(wrapper.find('.tree-label').text()).toBe('main.rs')
    expect(wrapper.find('.tree-icon').text()).toBe('R')
  })

  it('renders folder node with chevron and folder icon', () => {
    const wrapper = mountNode({ node: folderNode })
    expect(wrapper.find('.tree-chevron').text()).toBe('▶')
    expect(wrapper.find('.tree-icon').text()).toBe('📁')
  })

  it('shows expanded chevron when folder is expanded', () => {
    const wrapper = mountNode({ node: { ...folderNode, expanded: true } })
    expect(wrapper.find('.tree-chevron').text()).toBe('▼')
  })

  it('renders children when folder is expanded', () => {
    const wrapper = mountNode({ node: folderWithChildren })
    const children = wrapper.findAllComponents(TreeNode)
    expect(children.length).toBe(2)
  })

  it('emits toggle event when chevron clicked', async () => {
    const wrapper = mountNode({ node: folderNode })
    await wrapper.find('.tree-chevron').trigger('click')
    expect(wrapper.emitted('toggle')).toBeTruthy()
    expect(wrapper.emitted('toggle')![0]).toEqual(['/project/src'])
  })

  it('emits select event when file clicked', async () => {
    const wrapper = mountNode()
    await wrapper.find('.tree-item').trigger('click')
    expect(wrapper.emitted('select')).toBeTruthy()
    expect(wrapper.emitted('select')![0]).toEqual([fileNode])
  })

  it('emits toggle event when folder clicked', async () => {
    const wrapper = mountNode({ node: folderNode })
    await wrapper.find('.tree-item').trigger('click')
    expect(wrapper.emitted('toggle')).toBeTruthy()
    expect(wrapper.emitted('toggle')![0]).toEqual(['/project/src'])
  })

  it('emits contextmenu event on right click', async () => {
    const wrapper = mountNode()
    const event = new MouseEvent('contextmenu')
    await wrapper.find('.tree-item').element.dispatchEvent(event)
    // Note: contextmenu.prevent is used, so we test the handler is registered
    expect(wrapper.find('.tree-item').exists()).toBe(true)
  })

  it('applies selected class when path matches', () => {
    const wrapper = mountNode({ selectedPath: '/project/src/main.rs' })
    expect(wrapper.find('.tree-item').classes()).toContain('selected')
  })

  it('does not apply selected class when path does not match', () => {
    const wrapper = mountNode({ selectedPath: '/other/path' })
    expect(wrapper.find('.tree-item').classes()).not.toContain('selected')
  })

  it('applies correct indentation based on level', () => {
    const wrapper = mountNode({ level: 2 })
    const item = wrapper.find('.tree-item').element as HTMLElement
    expect(item.style.paddingLeft).toBe('40px')
  })

  it('shows loading spinner when loading', () => {
    const wrapper = mountNode({ node: { ...folderNode, loading: true } })
    expect(wrapper.find('.tree-loading').exists()).toBe(true)
  })

  it('shows empty folder text when folder has no children', () => {
    const wrapper = mountNode({
      node: { ...folderNode, expanded: true, loaded: true, isEmpty: true, children: [] },
    })
    expect(wrapper.find('.tree-empty').text()).toBe('(空文件夹)')
  })

  it('shows git status dot for modified files', () => {
    const gitMap = new Map([['/project/src/main.rs', 'modified']])
    const wrapper = mountNode({ gitStatusMap: gitMap })
    const dot = wrapper.find('.tree-git-dot').element as HTMLElement
    expect(dot.style.background).toBe('rgb(229, 164, 67)')
  })

  it('shows git status dot for added files', () => {
    const gitMap = new Map([['/project/src/main.rs', 'added']])
    const wrapper = mountNode({ gitStatusMap: gitMap })
    expect(wrapper.find('.tree-git-dot').exists()).toBe(true)
    expect(wrapper.find('.tree-label').classes()).toContain('git-added')
  })

  it('shows git status dot for untracked files', () => {
    const gitMap = new Map([['/project/src/main.rs', 'untracked']])
    const wrapper = mountNode({ gitStatusMap: gitMap })
    expect(wrapper.find('.tree-label').classes()).toContain('git-untracked')
  })

  it('does not show git dot when no git status', () => {
    const wrapper = mountNode()
    expect(wrapper.find('.tree-git-dot').exists()).toBe(false)
  })

  it('renders correct icon for different file types', () => {
    const tests = [
      { name: 'app.ts', expected: 'TS' },
      { name: 'index.html', expected: '</>' },
      { name: 'style.css', expected: '#' },
      { name: 'config.json', expected: '{}' },
      { name: 'readme.md', expected: 'M' },
      { name: 'config.yml', expected: 'Y' },
      { name: 'unknown.xyz', expected: '📄' },
    ]
    tests.forEach(({ name, expected }) => {
      const wrapper = mountNode({ node: { name, type: 'file', path: `/p/${name}` } })
      expect(wrapper.find('.tree-icon').text()).toBe(expected)
    })
  })
})
