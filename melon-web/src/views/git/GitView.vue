<template>
  <div class="git-view">
    <!-- 非 Git 仓库提示 -->
    <div v-if="!git.isRepo.value" class="git-empty">
      <div class="empty-icon">🔀</div>
      <div class="empty-title">当前文件夹不是 Git 仓库</div>
      <div class="empty-desc">打开一个包含 .git 目录的工作区后，此处将显示变更状态</div>
    </div>

    <template v-else>
      <!-- 分支信息 -->
      <div class="git-header">
        <span class="branch-icon">🔀</span>
        <span class="branch-name">{{ git.branch.value || '未知分支' }}</span>
        <span v-if="git.status.value.ahead > 0" class="branch-badge">↑{{ git.status.value.ahead }}</span>
        <span v-if="git.status.value.behind > 0" class="branch-badge">↓{{ git.status.value.behind }}</span>
        <button class="refresh-btn" title="刷新" @click="git.refresh()">↻</button>
      </div>

      <!-- 提交错误提示 -->
      <div v-if="commitError" class="commit-error" style="margin: 4px 10px; padding: 6px 8px; background: rgba(241, 76, 76, 0.12); border: 1px solid #f14c4c; border-radius: 3px; color: #f14c4c; font-size: 11px;">
        {{ commitError }}
        <div v-if="git.conflictedChanges.value.length > 0" class="conflict-hint" style="margin-top: 4px; opacity: 0.85;">
          冲突文件：{{ git.conflictedChanges.value.map(shortenPath).join('、') }}
        </div>
      </div>

      <!-- 提交区 -->
      <div class="commit-area">
        <input
          v-model="commitMessage"
          class="commit-input"
          placeholder="提交信息（Ctrl+Enter 提交）"
          @keydown.ctrl.enter="handleCommit"
        />
        <button class="commit-btn" :disabled="!commitMessage.trim() || committing" @click="handleCommit">
          {{ committing ? '提交中...' : '提交' }}
        </button>
      </div>

      <!-- 冲突分组 -->
      <div v-if="git.conflictedChanges.value.length > 0" class="change-group conflicted">
        <div class="group-title">冲突 ({{ git.conflictedChanges.value.length }})</div>
        <div
          v-for="path in git.conflictedChanges.value"
          :key="path"
          class="change-item"
          @click="selectDiff(path, false)"
        >
          <span class="status-dot conflicted"></span>
          <span class="file-path">{{ shortenPath(path) }}</span>
        </div>
      </div>

      <!-- 更改分组 -->
      <div v-if="git.worktreeChanges.value.length > 0" class="change-group">
        <div class="group-title">更改 ({{ git.worktreeChanges.value.length }})</div>
        <div
          v-for="item in git.worktreeChanges.value"
          :key="item.path"
          class="change-item"
          @click="selectDiff(item.path, false)"
        >
          <span class="status-dot" :class="item.code"></span>
          <span class="file-path">{{ shortenPath(item.path) }}</span>
          <div class="item-actions">
            <button class="action-btn" title="暂存" @click.stop="git.stage([item.path])">+</button>
            <button class="action-btn danger" title="丢弃" @click.stop="confirmDiscard(item.path)">×</button>
          </div>
        </div>
      </div>

      <!-- 已暂存分组 -->
      <div v-if="git.stagedChanges.value.length > 0" class="change-group">
        <div class="group-title">已暂存 ({{ git.stagedChanges.value.length }})</div>
        <div
          v-for="item in git.stagedChanges.value"
          :key="item.path"
          class="change-item"
          @click="selectDiff(item.path, true)"
        >
          <span class="status-dot" :class="item.code"></span>
          <span class="file-path">{{ shortenPath(item.path) }}</span>
          <div class="item-actions">
            <button class="action-btn" title="取消暂存" @click.stop="git.unstage([item.path])">−</button>
          </div>
        </div>
      </div>

      <!-- Diff 预览 -->
      <div v-if="selectedPath" class="diff-preview">
        <DiffEditorView :path="selectedPath" :staged="selectedStaged" />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import { useGit } from '@/composables/useGit'
import { onPanelAction } from '@/composables/useEventBus'
import { confirmDialog } from '@/composables/useConfirmDialog'
import DiffEditorView from '@/components/editor/DiffEditorView.vue'

const git = useGit()

const commitMessage = ref('')
const committing = ref(false)
const selectedPath = ref('')
const selectedStaged = ref(false)

function shortenPath(path: string): string {
  const parts = path.split('/')
  return parts.length > 2 ? `.../${parts.slice(-2).join('/')}` : path
}

function selectDiff(path: string, staged: boolean) {
  selectedPath.value = path
  selectedStaged.value = staged
}

async function confirmDiscard(path: string) {
  const ok = await confirmDialog({
    title: '丢弃改动',
    message: `丢弃 ${shortenPath(path)} 的改动？`,
    hint: '此操作不可撤销。',
    confirmText: '丢弃',
  })
  if (ok) {
    git.discard([path])
  }
}

const commitError = ref('')

async function handleCommit() {
  const msg = commitMessage.value.trim()
  if (!msg || committing.value) return

  committing.value = true
  commitError.value = ''
  try {
    await git.commit(msg)
    commitMessage.value = ''
  } catch (e: any) {
    const conflicts = git.conflictedChanges.value
    if (conflicts.length > 0) {
      commitError.value = `提交失败：存在 ${conflicts.length} 个未解决冲突`
    } else {
      commitError.value = e?.message || '提交失败'
    }
  } finally {
    committing.value = false
  }
}

// header action：git:refresh 刷新状态
let unsubPanel: (() => void) | null = null
onMounted(() => {
  unsubPanel = onPanelAction(({ viewId, actionId }) => {
    if (viewId !== 'git') return
    if (actionId === 'refresh') {
      git.refresh()
    }
  })
})
onUnmounted(() => {
  unsubPanel?.()
})
</script>

<style scoped>
.git-view {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  font-size: 12px;
}

.git-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  gap: 8px;
  color: var(--text-secondary);
}

.empty-icon {
  font-size: 32px;
  opacity: 0.5;
}

.empty-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
}

.empty-desc {
  font-size: 12px;
}

.git-header {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border-color);
}

.branch-icon {
  font-size: 13px;
}

.branch-name {
  font-weight: 500;
  color: var(--text-primary);
}

.branch-badge {
  font-size: 11px;
  color: var(--text-secondary);
  background: var(--bg-light);
  padding: 1px 5px;
  border-radius: 3px;
}

.refresh-btn {
  margin-left: auto;
  background: none;
  border: none;
  color: var(--text-secondary);
  cursor: pointer;
  font-size: 14px;
  padding: 2px 6px;
  border-radius: 3px;
}

.refresh-btn:hover {
  background: var(--bg-light);
  color: var(--text-bright);
}

.commit-area {
  display: flex;
  gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border-color);
}

.commit-input {
  flex: 1;
  background: var(--bg-darkest);
  border: 1px solid var(--border-color);
  color: var(--text-primary);
  padding: 5px 8px;
  border-radius: 3px;
  font-size: 12px;
  outline: none;
}

.commit-input:focus {
  border-color: var(--accent-orange);
}

.commit-btn {
  background: var(--accent-orange);
  border: none;
  color: #fff;
  padding: 5px 12px;
  border-radius: 3px;
  cursor: pointer;
  font-size: 12px;
}

.commit-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.change-group {
  padding: 6px 0;
  border-bottom: 1px solid var(--border-color);
}

.change-group.conflicted {
  background: rgba(241, 76, 76, 0.08);
}

.group-title {
  padding: 4px 10px;
  font-weight: 600;
  color: var(--text-secondary);
  font-size: 11px;
  text-transform: uppercase;
}

.change-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
  cursor: pointer;
  position: relative;
}

.change-item:hover {
  background: var(--bg-light);
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.status-dot.modified { background: #e5a443; }
.status-dot.added { background: #73c991; }
.status-dot.deleted { background: #f14c4c; }
.status-dot.untracked { background: #6c6c6c; }
.status-dot.staged { background: #4a90d9; }
.status-dot.staged-modified { background: #b07adb; }
.status-dot.staged-renamed { background: #51a0b5; }
.status-dot.renamed { background: #51a0b5; }
.status-dot.conflicted { background: #f14c4c; box-shadow: 0 0 4px #f14c4c; }

.file-path {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-primary);
}

.item-actions {
  display: none;
  gap: 4px;
}

.change-item:hover .item-actions {
  display: flex;
}

.action-btn {
  width: 20px;
  height: 20px;
  border: none;
  background: var(--bg-darkest);
  color: var(--text-secondary);
  cursor: pointer;
  border-radius: 3px;
  font-size: 12px;
  line-height: 1;
}

.action-btn:hover {
  background: var(--accent-orange);
  color: #fff;
}

.action-btn.danger:hover {
  background: #f14c4c;
}

.diff-preview {
  flex: 1;
  min-height: 200px;
  border-top: 1px solid var(--border-color);
}
</style>
