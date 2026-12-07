import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import SettingField from '../SettingField.vue'
import type { SettingFieldSchema } from '@/composables/settings-types'

const arraySchema: SettingFieldSchema = {
  type: 'array',
  default: [],
  description: '追加排除（gitignore 语法，如 *.log、vendor/）',
}

function mountField(modelValue: unknown, props: Record<string, unknown> = {}) {
  return mount(SettingField, {
    props: { fieldKey: 'add', schema: arraySchema, modelValue, ...props },
  })
}

describe('SettingField array 编辑器', () => {
  it('按值渲染 chips 列表', () => {
    const wrapper = mountField(['*.log', 'vendor/'])
    const chips = wrapper.findAll('.setting-field__chip')
    expect(chips).toHaveLength(2)
    expect(chips[0].text()).toContain('*.log')
    expect(chips[1].text()).toContain('vendor/')
  })

  it('空列表渲染占位与输入框', () => {
    const wrapper = mountField([])
    expect(wrapper.findAll('.setting-field__chip')).toHaveLength(0)
    expect(wrapper.find('.setting-field__chips-empty').exists()).toBe(true)
    expect(wrapper.find('.setting-field__array-input input').exists()).toBe(true)
  })

  it('非数组值兜底为空列表渲染（不抛错）', () => {
    const wrapper = mountField(undefined)
    expect(wrapper.findAll('.setting-field__chip')).toHaveLength(0)
    expect(wrapper.find('.setting-field__chips-empty').exists()).toBe(true)
  })

  it('输入回车添加项并 emit 新列表，输入框清空', async () => {
    const wrapper = mountField([])
    const input = wrapper.find('.setting-field__array-input input')
    await input.setValue('*.log')
    await input.trigger('keydown.enter')
    expect(wrapper.emitted('update:modelValue')).toEqual([[['*.log']]])
    expect((input.element as HTMLInputElement).value).toBe('')
  })

  it('点击"添加"按钮添加项', async () => {
    const wrapper = mountField(['a'])
    await wrapper.find('.setting-field__array-input input').setValue('b')
    await wrapper.find('.setting-field__array-add').trigger('click')
    expect(wrapper.emitted('update:modelValue')).toEqual([[['a', 'b']]])
  })

  it('点击 chip 删除按钮移除对应项', async () => {
    const wrapper = mountField(['a', 'b', 'c'])
    await wrapper.findAll('.setting-field__chip-remove')[1].trigger('click')
    expect(wrapper.emitted('update:modelValue')).toEqual([[['a', 'c']]])
  })

  it('重复项不追加（去重）', async () => {
    const wrapper = mountField(['a'])
    await wrapper.find('.setting-field__array-input input').setValue('a')
    await wrapper.find('.setting-field__array-add').trigger('click')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('空白输入不追加', async () => {
    const wrapper = mountField([])
    await wrapper.find('.setting-field__array-input input').setValue('   ')
    await wrapper.find('.setting-field__array-add').trigger('click')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(wrapper.find('.setting-field__array-add').attributes('disabled')).toBeDefined()
  })

  it('inherited 时输入/添加/删除禁用并显示继承徽章', () => {
    const wrapper = mountField(['a'], { inherited: true })
    expect(wrapper.find('.setting-field__array-input input').attributes('disabled')).toBeDefined()
    expect(wrapper.find('.setting-field__array-add').attributes('disabled')).toBeDefined()
    expect(wrapper.find('.setting-field__chip-remove').attributes('disabled')).toBeDefined()
    expect(wrapper.find('.setting-field__badge').exists()).toBe(true)
  })

  it('渲染 description 说明文案', () => {
    const wrapper = mountField([])
    expect(wrapper.find('.setting-field__desc').text()).toContain('gitignore')
  })
})
