import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import HelpDocsView from '../HelpDocsView.vue'
import { contributionApi } from '@/api/contribution'

// 数据源已切 docs 贡献域（#melon-help 插件供给）：mock contributionApi，
// 树形条目 files=[{path:'chapter.md',content}]（v1.1 wire 形态）
vi.mock('@/api/contribution', () => ({
  contributionApi: {
    contributions: vi.fn(),
  },
}))

const chaptersPayload = () => ({
  contributions: [
    {
      contributor: '#melon-help',
      state: 'Running',
      entries: [
        {
          id: '01-overview',
          content: '',
          files: [
            {
              path: 'chapter.md',
              content:
                '# Melon Work 总览\n\n总览正文。\n\n## 架构一分钟\n\n三段式。\n\n| 段 | 说明 |\n|---|---|\n| 前端 | Vue3 |\n',
            },
          ],
        },
        {
          id: '08-ai-playbook',
          content: '',
          files: [
            {
              path: 'chapter.md',
              content: '# AI 操作手册\n\n清单与避坑。\n\n## 高频坑\n\n见技能。\n',
            },
          ],
        },
      ],
    },
  ],
})

describe('HelpDocsView', () => {
  beforeEach(() => {
    vi.mocked(contributionApi.contributions).mockReset()
    vi.mocked(contributionApi.contributions).mockResolvedValue(chaptersPayload() as any)
  })

  it('renders chapters from docs contributions sorted by id', async () => {
    const wrapper = mount(HelpDocsView)
    await flushPromises()
    expect(contributionApi.contributions).toHaveBeenCalledWith('docs')
    const items = wrapper.findAll('.chapter-item')
    expect(items.length).toBe(2)
    expect(items[0].text()).toContain('总览')
    expect(items[0].text()).toContain('01')
    expect(items[1].text()).toContain('AI 操作手册')
  })

  it('renders chapter markdown as sanitized html', async () => {
    const wrapper = mount(HelpDocsView)
    await flushPromises()
    const body = wrapper.find('.markdown-body')
    expect(body.exists()).toBe(true)
    expect(body.find('h1').text()).toContain('Melon Work 总览')
    expect(body.findAll('table').length).toBeGreaterThan(0)
  })

  it('sanitizes html in markdown content', async () => {
    vi.mocked(contributionApi.contributions).mockResolvedValue({
      contributions: [
        {
          contributor: '#melon-help',
          state: 'Running',
          entries: [
            {
              id: '01-x',
              content: '',
              files: [
                {
                  path: 'chapter.md',
                  content: '# 标题\n\n<script>alert(1)</script><iframe src="x"></iframe>\n',
                },
              ],
            },
          ],
        },
      ],
    } as any)
    const wrapper = mount(HelpDocsView)
    await flushPromises()
    expect(wrapper.find('.markdown-body script').exists()).toBe(false)
    expect(wrapper.find('.markdown-body iframe').exists()).toBe(false)
  })

  it('switches chapter on click', async () => {
    const wrapper = mount(HelpDocsView)
    await flushPromises()
    const items = wrapper.findAll('.chapter-item')
    await items[items.length - 1].trigger('click')
    expect(wrapper.find('.markdown-body h1').text()).toContain('AI 操作手册')
  })

  it('shows outline headings of active chapter in nav', async () => {
    const wrapper = mount(HelpDocsView)
    await flushPromises()
    expect(wrapper.findAll('.nav-heading').length).toBeGreaterThan(0)
  })

  it('shows empty state when no docs contributions', async () => {
    vi.mocked(contributionApi.contributions).mockResolvedValue({ contributions: [] } as any)
    const wrapper = mount(HelpDocsView)
    await flushPromises()
    expect(wrapper.find('.help-state').text()).toContain('未找到文档贡献')
    expect(wrapper.findAll('.chapter-item').length).toBe(0)
  })

  it('shows error state when contributions rpc fails', async () => {
    vi.mocked(contributionApi.contributions).mockRejectedValue(new Error('boom'))
    const wrapper = mount(HelpDocsView)
    await flushPromises()
    expect(wrapper.find('.help-state-error').text()).toContain('文档加载失败')
  })
})
