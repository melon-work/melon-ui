import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import FilterInput from '../FilterInput.vue'

describe('FilterInput', () => {
  it('renders with empty modelValue', () => {
    const wrapper = mount(FilterInput, {
      props: { modelValue: '' }
    })
    expect(wrapper.find('input').exists()).toBe(true)
    expect(wrapper.find('input').element.value).toBe('')
  })

  it('emits update:modelValue on input', async () => {
    const wrapper = mount(FilterInput, {
      props: { modelValue: '' }
    })
    await wrapper.find('input').setValue('main')
    expect(wrapper.emitted('update:modelValue')).toBeTruthy()
    expect(wrapper.emitted('update:modelValue')![0]).toEqual(['main'])
  })

  it('emits clear when clear button clicked', async () => {
    const wrapper = mount(FilterInput, {
      props: { modelValue: 'test' }
    })
    await wrapper.find('.clear-btn').trigger('click')
    expect(wrapper.emitted('clear')).toBeTruthy()
  })

  it('clear button hidden when modelValue is empty', () => {
    const wrapper = mount(FilterInput, {
      props: { modelValue: '' }
    })
    expect(wrapper.find('.clear-btn').exists()).toBe(false)
  })
})
