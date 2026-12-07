<template>
  <div ref="editorContainer" class="monaco-editor-container"></div>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'
import * as monaco from 'monaco-editor'
import 'monaco-editor/min/vs/editor/editor.main.css'
import { getEditorOptions } from '@/utils/monaco-setup'

// MonacoEnvironment（worker 配置）已迁入 @/utils/monaco-setup 的 setupMonaco()，
// 由 main.ts 入口统一执行，本组件不再重复配置。

const props = defineProps<{
  modelValue: string
  language?: string
  onSave?: () => void | Promise<void>
  /** 换行模式；未传时沿用 getEditorOptions() 的默认值。变化时热应用（updateOptions） */
  wordWrap?: 'off' | 'on' | 'wordWrapColumn' | 'bounded'
  /** 创建时叠加在 getEditorOptions() 之上的额外 options（如 padding:{top:40}）。仅创建时生效，不做响应式热更新 */
  options?: monaco.editor.IStandaloneEditorConstructionOptions
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
  /** Monaco 实例已创建且快捷键注册完成，此后可安全调用 revealLine / restoreViewState 等方法 */
  ready: []
}>()

const editorContainer = ref<HTMLElement | null>(null)
let editor: monaco.editor.IStandaloneCodeEditor | null = null

onMounted(() => {
  nextTick(() => {
    if (!editorContainer.value) {
      console.warn('[MonacoEditor] container ref is null, skipping init')
      return
    }

    console.log('[MonacoEditor] create editor start, container:', !!editorContainer.value)
    // 合并优先级：getEditorOptions() < options prop < wordWrap prop。
    // options 是对象型 prop（父组件传字面量时每次渲染都是新引用），只在创建时读取一次，不做 watch。
    editor = monaco.editor.create(editorContainer.value, {
      ...getEditorOptions(),
      ...(props.options ?? {}),
      value: props.modelValue,
      language: props.language || 'rust',
      ...(props.wordWrap !== undefined ? { wordWrap: props.wordWrap } : {}),
    })
    console.log('[MonacoEditor] create editor done')

    editor.onDidChangeModelContent(() => {
      emit('update:modelValue', editor?.getValue() || '')
    })

    // Ctrl+S 保存回调：onSave 可能是 async（MarkdownPreview/HtmlPreview 的 saveContent），
    // 必须捕获异常，否则写盘失败会被 Monaco 静默吞掉，用户无任何反馈。
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, async () => {
      try {
        const result = props.onSave?.() as unknown
        if (result instanceof Promise) {
          await result
        }
      } catch (err) {
        console.error('[MonacoEditor] Ctrl+S save failed:', err)
      }
    })

    // Ctrl+Shift+Enter: Complete Current Statement（IDEA 风格）
    // 与 EditorView.vue 保持一致：接受建议 → 行末补 ;/{} → 插入新行
    editor.addCommand(
      monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.Enter,
      () => {
        if (!editor) return
        const model = editor.getModel()
        if (!model) return
        const position = editor.getPosition()
        if (!position) return

        editor.trigger('keyboard', 'acceptSelectedSuggestion', null)

        const currentPosition = editor.getPosition() ?? position
        const lineContent = model.getLineContent(currentPosition.lineNumber)
        const trimmed = lineContent.trimEnd()
        const column = model.getLineMaxColumn(currentPosition.lineNumber)

        if (!/[;{]\s*$/.test(trimmed)) {
          const isBlockStart = /^\s*(pub\s+)?(async\s+)?(fn|if|for|while|loop|struct|enum|impl|trait|match|mod|unsafe)\b/.test(trimmed)
          const insertText = isBlockStart ? ' {' : ';'
          editor.executeEdits('complete-statement', [
            {
              range: new monaco.Range(currentPosition.lineNumber, column, currentPosition.lineNumber, column),
              text: insertText,
            },
          ])
        }

        editor.trigger('keyboard', 'editor.action.insertLineAfter', null)
      }
    )

    console.log('[MonacoEditor] initialized, value length:', props.modelValue?.length)

    // 父组件拿到的 ref 在 nextTick 回调执行前就已非空，无法据此判断实例是否可用，显式通知就绪
    emit('ready')
  })
})

watch(() => props.modelValue, (val) => {
  if (editor && editor.getValue() !== val) {
    editor.setValue(val)
    console.log('[MonacoEditor] setValue, length:', val?.length)
  }
})

watch(() => props.language, (lang) => {
  if (editor && lang) {
    const model = editor.getModel()
    if (model) {
      monaco.editor.setModelLanguage(model, lang)
    }
  }
})

// 换行模式热切换；传回 undefined 表示「沿用默认」，不覆盖编辑器当前值
watch(() => props.wordWrap, (w) => {
  if (w !== undefined && editor) {
    editor.updateOptions({ wordWrap: w })
  }
})

onBeforeUnmount(() => {
  editor?.dispose()
  editor = null
})

defineExpose({
  revealLine(lineNumber: number) {
    editor?.revealLineInCenter(lineNumber)
  },

  /** 视口顶部可见的（分数）行号：整数部分是顶部那一行，小数部分是该行被滚过的高度比例（未换行长段落按视口高度插值用）。无 editor/model 时返回 null */
  getTopLine(): number | null {
    if (!editor) return null
    const model = editor.getModel()
    if (!model) return null

    const scrollTop = editor.getScrollTop()
    if (scrollTop <= 0) return 1

    // 二分找「行顶偏移 <= scrollTop」的最大行。不用 getVisibleRanges 推顶部行：
    // 它受 sticky scroll / 水平滚动影响。
    let lo = 1
    let hi = model.getLineCount()
    while (lo < hi) {
      const mid = Math.floor((lo + hi + 1) / 2)
      if (editor.getTopForLineNumber(mid) <= scrollTop) {
        lo = mid
      } else {
        hi = mid - 1
      }
    }

    // 小数部分：scrollTop 越过该行顶部的距离占一个行高的比例
    const lineHeight = editor.getOption(monaco.editor.EditorOption.lineHeight)
    const offset = scrollTop - editor.getTopForLineNumber(lo)
    const ratio = lineHeight > 0 ? offset / lineHeight : 0
    // clamp 到 [0, 1)：换行长行占多个行高时 ratio 会 ≥ 1。上界留余量而非取 1-ε，
    // 否则 lo + ratio 的浮点舍入可能进位成下一行
    return lo + Math.min(Math.max(ratio, 0), 0.999)
  },

  /** 把某行滚到视口顶部；若滚动后光标不在可视范围内，把光标落到该行首个非空白列（避免光标留在屏幕外） */
  revealLineAtTop(lineNumber: number): void {
    if (!editor) return
    const model = editor.getModel()
    if (!model) return
    // 非整数（如 getTopLine 的分数行号回传）与越界行号都 clamp 到合法行，monaco 对二者会直接抛错
    const floored = Math.floor(lineNumber)
    if (!Number.isFinite(floored)) return
    const line = Math.min(Math.max(1, floored), model.getLineCount())

    // 第 1 行「贴顶」就是文档开头：直接滚回 0。按行顶偏移滚会把顶部留白（padding.top）一并滚掉
    const top = line <= 1 ? 0 : editor.getTopForLineNumber(line)
    // 先按当前可滚动范围钳制：Monaco 会记住未钳制的请求值，等编辑器变可滚动时突然跳过去
    const maxTop = Math.max(0, editor.getScrollHeight() - editor.getLayoutInfo().height)
    editor.setScrollTop(Math.min(top, maxTop))

    const position = editor.getPosition()
    const visible = editor.getVisibleRanges()[0]
    if (!position || !visible) return
    if (position.lineNumber >= visible.startLineNumber && position.lineNumber <= visible.endLineNumber) return

    // 空行/纯空白行 getLineFirstNonWhitespaceColumn 返回 0，而 setPosition 不会修正列号，兜底到列 1
    editor.setPosition({
      lineNumber: line,
      column: Math.max(1, model.getLineFirstNonWhitespaceColumn(line)),
    })
  },

  /** 保存/恢复视图状态（光标、选区、滚动位置等），用于同一标签页再次挂载时还原 */
  getViewState(): monaco.editor.ICodeEditorViewState | null {
    return editor?.saveViewState() ?? null
  },
  restoreViewState(state: monaco.editor.ICodeEditorViewState | null): void {
    if (!editor || !state) return
    editor.restoreViewState(state)
  },
})
</script>

<style scoped>
.monaco-editor-container {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
</style>
