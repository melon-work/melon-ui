// AboutDialog 单测
// 覆盖：
// 1. 显示构建注入的前端版本号与构建标识（形状固定，数值随提交变化）
// 2. 后端版本：实体列表里有宿主实体时显示，取它的 version；并且自己调用了 refresh
// 3. 取不到宿主实体时（列表为空 / 拉取失败）后端版本那一行不显示，关于页其余部分照常

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const h = vi.hoisted(() => ({ entities: null as null | { value: any[] }, refresh: vi.fn() }))

vi.mock('@/composables/useEntities', async () => {
  const { ref } = await import('vue')
  const entities = ref<any[]>([])
  h.entities = entities
  // 与真实 useEntities 一致：不自己拉取，由调用方调 refresh()
  return { useEntities: () => ({ entities, refresh: h.refresh }) }
})

import AboutDialog from '@/views/about/AboutDialog.vue'
import { MELON_VERSION, MELON_BUILD_ID } from '@/version'
import type { EntityInfo } from '@/api/entity'

function entity(overrides: Partial<EntityInfo> = {}): EntityInfo {
  return {
    id: '#core-config',
    name: 'Config 配置中心',
    version: '9.9.9',
    description: '',
    type: 'internal',
    state: 'Running',
    category: ['core'],
    attributes: {},
    provides: { requests: [], notifications: [] },
    requires: [],
    ...overrides,
  }
}

const HOST = entity({ id: '#host', name: 'Melon Host', type: 'host', version: '0.1.1281' })

describe('AboutDialog', () => {
  beforeEach(() => {
    h.refresh.mockReset()
    h.refresh.mockResolvedValue(undefined)
    h.entities!.value = []
  })

  it('displays the injected frontend version with its build id', () => {
    const wrapper = mount(AboutDialog)
    const text = wrapper.find('.about-version').text()
    expect(text).toMatch(/^版本 \d+\.\d+\.\d+（(?:[0-9a-f]{9}|unknown)(?:\.dirty)?）$/)
    expect(text).toBe(`版本 ${MELON_VERSION}（${MELON_BUILD_ID}）`)
    expect(wrapper.find('.about-desc').text()).toContain('AI Harness')
  })

  it('shows the backend version from the host entity after refreshing the entity list', async () => {
    h.entities!.value = [entity(), HOST]
    const wrapper = mount(AboutDialog)
    expect(wrapper.find('.about-backend').exists()).toBe(false)
    await flushPromises()

    expect(h.refresh).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.about-backend').text()).toBe('后端版本 0.1.1281')
    // 前端版本与后端版本各显示各的
    expect(wrapper.find('.about-version').text()).not.toBe(wrapper.find('.about-backend').text())
  })

  it('hides the backend version when the entity list has no host entity', async () => {
    h.entities!.value = [entity(), entity({ id: '#plugin-x', type: 'plugin-stdio', name: 'x' })]
    const wrapper = mount(AboutDialog)
    await flushPromises()

    expect(h.refresh).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.about-backend').exists()).toBe(false)
    expect(wrapper.find('.about-version').text()).toContain('版本')
  })

  it('hides the backend version when the entity list cannot be loaded', async () => {
    h.refresh.mockRejectedValue(new Error('WebSocket not connected'))
    const wrapper = mount(AboutDialog)
    await flushPromises()

    expect(wrapper.find('.about-backend').exists()).toBe(false)
    expect(wrapper.find('.about-copyright').text()).toContain('Melon Work Team')
  })
})
