import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

const { downloadFileMock } = vi.hoisted(() => ({
  downloadFileMock: vi.fn(),
}))

vi.mock('@/api/fs', () => ({
  fsApi: {},
  downloadFile: downloadFileMock,
  binaryPreviewRejectReason: vi.fn(() => null),
}))

// 桩掉四个渲染器:动态 import(defineAsyncComponent)同样被 vi.mock 拦截。
// 各带独立 class 供断言"按扩展名分发到正确渲染器"。
vi.mock('@vue-office/pdf', () => ({
  default: {
    props: ['src'],
    emits: ['error'],
    template: '<div class="renderer-stub pdf-stub"><button class="trigger-error" @click="$emit(\'error\', new Error(\'invalid xref\'))" /></div>',
  },
}))
vi.mock('@vue-office/docx', () => ({
  default: { props: ['src'], template: '<div class="renderer-stub docx-stub" />' },
}))
vi.mock('@vue-office/excel', () => ({
  default: { props: ['src'], template: '<div class="renderer-stub xlsx-stub" />' },
}))
vi.mock('@vue-office/pptx', () => ({
  default: { props: ['src'], template: '<div class="renderer-stub pptx-stub" />' },
}))

import OfficePreview from '../OfficePreview.vue'

// 单字节 0x41 的 Uint8Array；mock 渲染器不看内容
const BYTES = new Uint8Array([0x41])

describe('OfficePreview', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // downloadFile（批次 6）返回 DownloadResult：组件消费 dl.bytes
    downloadFileMock.mockResolvedValue({ bytes: BYTES, size: BYTES.byteLength })
  })

  it('挂载后按扩展名加载并分发到 pdf 渲染器', async () => {
    const wrapper = mount(OfficePreview, {
      props: { data: { tabId: 'op-1', filePath: 'docs/report.pdf', title: 'report.pdf' } },
    })
    await flushPromises()
    await flushPromises() // defineAsyncComponent 解析是异步的

    expect(downloadFileMock).toHaveBeenCalledWith('docs/report.pdf')
    expect(wrapper.find('.pdf-stub').exists()).toBe(true)
  })

  it('docx / xlsx / pptx 分别分发到对应渲染器', async () => {
    for (const [file, cls] of [
      ['a/合同.docx', 'docx-stub'],
      ['b/数据.XLSX', 'xlsx-stub'], // 大小写不敏感
      ['c/slides.pptx', 'pptx-stub'],
    ] as const) {
      const wrapper = mount(OfficePreview, {
        props: { data: { tabId: 'op-x', filePath: file, title: file } },
      })
      await flushPromises()
      await flushPromises()
      expect(wrapper.find(`.${cls}`).exists(), file).toBe(true)
    }
  })

  it('旧版 .doc/.ppt 显示不支持提示,不发起读取', async () => {
    for (const file of ['old/legacy.doc', 'old/deck.ppt']) {
      const wrapper = mount(OfficePreview, {
        props: { data: { tabId: 'op-l', filePath: file, title: file } },
      })
      await flushPromises()
      expect(wrapper.find('.preview-error').text(), file).toContain('暂不支持预览')
      expect(downloadFileMock).not.toHaveBeenCalled()
    }
  })

  it('未指定路径显示错误', async () => {
    const wrapper = mount(OfficePreview, { props: { data: null } })
    await flushPromises()

    expect(wrapper.find('.preview-error').text()).toContain('未指定文档路径')
  })

  it('读取失败显示后端错误信息', async () => {
    downloadFileMock.mockRejectedValue(new Error('文件不存在'))
    const wrapper = mount(OfficePreview, {
      props: { data: { tabId: 'op-e', filePath: 'missing.pdf', title: 'missing.pdf' } },
    })
    await flushPromises()

    expect(wrapper.find('.preview-error').text()).toContain('文件不存在')
  })

  it('渲染器 error 事件转为错误提示', async () => {
    const wrapper = mount(OfficePreview, {
      props: { data: { tabId: 'op-r', filePath: 'bad.pdf', title: 'bad.pdf' } },
    })
    await flushPromises()
    await flushPromises()

    await wrapper.find('.pdf-stub .trigger-error').trigger('click')
    expect(wrapper.find('.preview-error').text()).toContain('文档渲染失败')
  })

  it('切换 filePath 重新加载,过期响应被丢弃', async () => {
    // 第一次请求挂起,期间切换到第二个文件;第一份晚到的结果不得覆盖第二份
    let resolveFirst!: (v: { bytes: Uint8Array; size: number }) => void
    downloadFileMock.mockImplementationOnce(
      () => new Promise((r) => { resolveFirst = r }),
    )
    const wrapper = mount(OfficePreview, {
      props: { data: { tabId: 'op-s', filePath: 'one.pdf', title: 'one.pdf' } },
    })
    await flushPromises()

    await wrapper.setProps({ data: { tabId: 'op-s', filePath: 'two.docx', title: 'two.docx' } })
    await flushPromises()
    await flushPromises()
    expect(wrapper.find('.docx-stub').exists()).toBe(true)

    resolveFirst({ bytes: new Uint8Array([0x41]), size: 1 })
    await flushPromises()
    // 迟到的 one.pdf 结果不应把视图改回 pdf
    expect(wrapper.find('.pdf-stub').exists()).toBe(false)
    expect(wrapper.find('.docx-stub').exists()).toBe(true)
  })
})
