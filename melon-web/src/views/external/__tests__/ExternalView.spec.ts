import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import ExternalView from '../ExternalView.vue'

describe('ExternalView', () => {
  it('renders empty message when no url provided', () => {
    const wrapper = mount(ExternalView, {
      props: { params: {} },
    })
    expect(wrapper.find('.external-empty').exists()).toBe(true)
    expect(wrapper.find('.external-empty').text()).toContain('未指定外部页面 URL')
  })

  it('renders iframe with provided url', () => {
    const wrapper = mount(ExternalView, {
      props: {
        params: { url: 'https://example.com/docs' },
      },
    })
    const iframe = wrapper.find('iframe')
    expect(iframe.exists()).toBe(true)
    expect(iframe.attributes('src')).toBe('https://example.com/docs')
  })

  it('renders iframe with sandbox attribute', () => {
    const wrapper = mount(ExternalView, {
      props: { params: { url: 'https://example.com' } },
    })
    const iframe = wrapper.find('iframe')
    expect(iframe.attributes('sandbox')).toBe('allow-scripts allow-same-origin allow-forms allow-popups')
  })

  it('updates iframe src when params change', async () => {
    const wrapper = mount(ExternalView, {
      props: { params: { url: 'https://first.com' } },
    })
    expect(wrapper.find('iframe').attributes('src')).toBe('https://first.com')

    await wrapper.setProps({ params: { url: 'https://second.com' } })
    expect(wrapper.find('iframe').attributes('src')).toBe('https://second.com')
  })

  it('renders empty message when url is empty string', () => {
    const wrapper = mount(ExternalView, {
      props: { params: { url: '' } },
    })
    expect(wrapper.find('.external-empty').exists()).toBe(true)
  })
})
