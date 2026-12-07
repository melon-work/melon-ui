<template>
  <!-- 启动画面（web/desktop 统一首屏）：booting/error 显示 splash，消除 desktop 跳过登录时登录页闪现 -->
  <SplashScreen v-if="bootState.phase !== 'ready'" />
  <LoginView v-else-if="!authState.isAuthenticated" />
  <div v-else class="app" :style="cssVars">
    <TitleBar />
    <!-- 断线提示横幅：静默重连期间（isAuthenticated 保留、isConnected=false）告知用户连接状态 -->
    <div v-if="authState.isAuthenticated && !authState.isConnected" class="connection-banner">
      <span class="banner-dot"></span>
      <span v-if="authState.isConnecting">与后端的连接已断开，正在重连…</span>
      <span v-else>与后端的连接已断开，等待自动重连…</span>
    </div>
    <DialogManager :dialogs="activeDialogs" @close="closeDialog" />
    <!-- 通用命令式确认/输入弹窗宿主（useConfirmDialog 的 confirmDialog/promptDialog 渲染于此） -->
    <ConfirmDialogHost />
    <ModalDialog
      :visible="unsavedDialogState.visible"
      title="未保存的修改"
      width="440px"
      close-on-overlay
      @cancel="onUnsavedChoice('cancel')"
    >
      <p>文件 "{{ unsavedDialogState.fileName }}" 有未保存的修改，是否保存？</p>
      <template #footer>
        <button class="dialog-btn primary" @click="onUnsavedChoice('save')">保存</button>
        <button class="dialog-btn" @click="onUnsavedChoice('dontSave')">不保存</button>
        <button class="dialog-btn" @click="onUnsavedChoice('cancel')">取消</button>
      </template>
    </ModalDialog>
    <ModalDialog
      :visible="externalChangeDialogState.visible"
      title="文件已被外部修改"
      width="440px"
      @cancel="onExternalChangeChoice('keep')"
    >
      <p>文件 "{{ externalChangeDialogState.fileName }}" 已被外部程序修改，是否重新加载？</p>
      <template #footer>
        <button class="dialog-btn primary" @click="onExternalChangeChoice('reload')">重新加载</button>
        <button class="dialog-btn" @click="onExternalChangeChoice('keep')">保留当前</button>
      </template>
    </ModalDialog>
    <div class="main-content">
      <ActivityIconBar side="left" :activeViews="activeViews" :activePluginIds="activePluginIds" />
      <div class="center-column">
        <div class="center-area">
          <LeftPanel
            :viewId="activeViews.left"
            :params="panelParams.left"
            :width="leftWidth"
            :floating="panelDisplayModes.left === 'floating'"
            :resizing="isResizing === 'left'"
            @close="closeLeftPanel"
          />
          <SplitterHandle
            v-if="activeViews.left"
            direction="vertical"
            :currentSize="leftWidth"
            :active="isResizing === 'left'"
            :floatingSide="panelDisplayModes.left === 'floating' ? 'left' : undefined"
            :floatingOffset="leftWidth"
            @startResize="(x, y) => handleStartResize('left', x, y)"
            @resetDefault="resetToDefault('left')"
          />
          <MainArea
            :tabs="mainTabState.tabs"
            :activeTabId="mainTabState.activeTabId"
            @activateTab="activateMainTab"
            @closeTab="closeMainTab"
          />
          <SplitterHandle
            v-if="activeViews.right"
            direction="vertical"
            :currentSize="rightWidth"
            :active="isResizing === 'right'"
            :floatingSide="panelDisplayModes.right === 'floating' ? 'right' : undefined"
            :floatingOffset="rightWidth"
            @startResize="(x, y) => handleStartResize('right', x, y)"
            @resetDefault="resetToDefault('right')"
          />
          <RightPanel
            :viewId="activeViews.right"
            :params="panelParams.right"
            :width="rightWidth"
            :floating="panelDisplayModes.right === 'floating'"
            :resizing="isResizing === 'right'"
            @close="closeRightPanel"
          />
        </div>
        <SplitterHandle
          v-if="activeViews.bottomLeft || activeViews.bottomRight"
          direction="horizontal"
          :currentSize="bottomHeight"
          :active="isResizing === 'bottom'"
          :floatingSide="panelDisplayModes.bottom === 'floating' ? 'bottom' : undefined"
          :floatingOffset="bottomHeight"
          @startResize="(x, y) => handleStartResize('bottom', x, y)"
          @resetDefault="resetToDefault('bottom')"
        />
        <BottomPanel
          :leftViewId="activeViews.bottomLeft"
          :rightViewId="activeViews.bottomRight"
          :leftParams="panelParams.bottomLeft"
          :rightParams="panelParams.bottomRight"
          :height="bottomHeight"
          :floating="panelDisplayModes.bottom === 'floating'"
          :resizing="isResizing === 'bottom'"
          @closeSide="closeBottomSide"
        />
      </div>
      <ActivityIconBar side="right" :activeViews="activeViews" :activePluginIds="activePluginIds" />
    </div>
    <StatusBar />
    <!-- phase6 通知系统 toast（泛化自 LspMessageToast，统一 error/warning/info/success 四级） -->
    <NotificationToast />
    <!-- phase15 统一右键菜单单例浮层（全局唯一打开状态，Teleport to body） -->
    <ContextMenuHost />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import TitleBar from '@/components/TitleBar.vue'
import ActivityIconBar from '@/components/ActivityIconBar.vue'
import LeftPanel from '@/components/LeftPanel.vue'
import RightPanel from '@/components/RightPanel.vue'
import MainArea from '@/components/MainArea.vue'
import BottomPanel from '@/components/BottomPanel.vue'
import StatusBar from '@/components/StatusBar.vue'
import DialogManager from '@/components/DialogManager.vue'
import ModalDialog from '@/components/ModalDialog.vue'
import ConfirmDialogHost from '@/components/ConfirmDialogHost.vue'
import { applyTheme } from '@/theme'
import themeConfig from '@/config/theme.json'
import { onViewAction, onCmdAction, emitViewAction, on } from '@/composables/useEventBus'
import { registerHandler, executeCommand, matchShortcut } from '@/composables/useCommandRegistry'
import { setContext } from '@/composables/useContextKeys'
import { emit } from '@/composables/useEventBus'
import { viewRegistry, type PanelSizeOptions } from '@/views/ViewRegistry'
import { authState, rpcClient } from '@/api/client'
import { usePluginManager } from '@/composables/usePluginManager'
import { usePlugins } from '@/composables/usePlugins'
import { modelManager, unsavedDialogState, externalChangeDialogState, type UnsavedChoice, type ExternalChangeChoice } from '@/composables/useModelManager'
import { usePanelResize, type PanelTarget } from '@/composables/usePanelResize'
import { loadBarPrefsOnReady } from '@/composables/useBarPrefsBoot'
import SplitterHandle from '@/components/SplitterHandle.vue'
import NotificationToast from '@/components/NotificationToast.vue'
import ContextMenuHost from '@/components/ContextMenuHost.vue'
import { pushNotification, type NotificationLevel } from '@/composables/useNotifications'
import { workspaceApi } from '@/api/workspace'
import { useTasks } from '@/composables/useTasks'
import { useTests } from '@/composables/useTests'
import { useFlows } from '@/composables/useFlows'
import { resolveViewId } from '@/composables/useIntentRouting'
import { lspClient } from '@/composables/useLspClient'
import { useGit } from '@/composables/useGit'
import { useAi } from '@/composables/useAi'
import { useWater } from '@/composables/useWater'
import { registerWorkspaceSwitcher } from '@/composables/useWorkspaceSwitch'
import { confirmDialog } from './composables/useConfirmDialog'
import { useSearch } from '@/composables/useSearch'
import { initSnippets } from '@/composables/useSnippets'
import { loadTokenizers } from '@/utils/monaco-setup'
import { createDoubleShiftDetector } from '@/utils/doubleShift'
import { loadLanguageRegistry } from '@/composables/useLanguageRegistry'
import { initFocusTracker, getFocusedViewId } from '@/composables/useFocusTracker'
import { dispatchViewContextBinding } from '@/composables/useViewContextRegistry'
// 阶段7:统一配置系统中枢 + 分发中心 + ensure 门控
import { initConfigChangedDispatch, ensureAllConfigsLoaded, useSettings } from '@/composables/useSettings'
// 内建设置域 JSON 声明统一加载（src/config/settings/*.json → settingsRegistry），
// 必须先于各域行为模块与 ensureAllConfigsLoaded（域声明是 ensure 枚举的来源）
import '@/composables/builtin-settings'
// 阶段7:各配置域行为模块(side-effect import,模块加载即注册 registerApply；声明已在 builtin-settings)
// 必须在 ensureAllConfigsLoaded 调用前加载,否则域未注册,ensure 不包含该域
// useKeybindings 已被 useCommandRegistry 传递加载(注册 keybindings/default 域 + apply handler)
// useEditorConfig/useAppearance/useTerminalConfig 各自注册 apply
// useWatchSettings 注册 core.watch 域（文件监听 L3 全局差量，apply → refreshWatchers）
import '@/composables/useEditorConfig'
import '@/composables/useAppearance'
import '@/composables/useTerminalConfig'
import '@/composables/useWatchSettings'
// 语言设置域动态注册（languages/{lang} → settingsRegistry，取代原 useLspSettings 旁路；
// watch 内置默认表 immediate 注册，须先于 ensureAllConfigsLoaded）
import '@/composables/useLanguageSettingsDomains'
// useLayout 注册 layout 域（面板显示模式）；值导入因 App.vue 需消费 panelDisplayModes/toggle
import { useLayout } from '@/composables/useLayout'
import LoginView from '@/views/login/LoginView.vue'
import SplashScreen from '@/views/boot/SplashScreen.vue'
import { bootState, isDesktopMode } from '@/composables/useBoot'
import { api } from '@/api/index'
import type {
  ActiveViewState,
  DialogInstance,
  MainTabState,
  MainTab,
  ViewActionPayload,
} from '@/types/config'

const git = useGit()
const ai = useAi()
const water = useWater()
const search = useSearch()
// 阶段7：统一配置系统中枢单例（提供 currentRootPath / loadDomain / setDomain 等）
const settings = useSettings()

// 面板显示模式（embedded 嵌入 / floating 悬浮）：layout 设置域响应式状态，
// 设置页表单与 panel.*-mode-toggle 命令共用同一数据源（togglePanelDisplayMode）
const { panelDisplayModes, togglePanelDisplayMode, toggleContentWidthMode } = useLayout()

let lastWorkspaceRootPath: string | null = null

// 启动默认收起所有面板：首屏聚焦 main 区欢迎页（空项目面板/空结构/闲置终端均为噪声，
// 终端面板挂载还会白启动一个 PTY）。打开工作区时 loadWorkspace / OpenFolderDialog
// 会展开左面板；结构、终端等由用户经图标栏/菜单按需打开。
const activeViews = ref<ActiveViewState>({
  left: null,
  right: null,
  bottomLeft: null,
  bottomRight: null,
})

const panelParams = ref<Record<string, Record<string, any> | undefined>>({
  left: undefined,
  right: undefined,
  bottomLeft: undefined,
  bottomRight: undefined,
})

/** 各面板区 panelParams 所属的 viewId：params 只对其所属视图生效。
 * 切换到不同视图时据此清掉旧 params（否则旧视图残留会串台，
 * 如 wujie 插件面板的 params.title 会一直盖住静态视图的注册表标题）；
 * 同一视图收起再展开则保留以恢复状态 */
const panelParamsViewId = ref<Record<string, string | undefined>>({
  left: undefined,
  right: undefined,
  bottomLeft: undefined,
  bottomRight: undefined,
})

/** 各面板区当前展示的插件面板（wujie-plugin 视图）对应的 pluginId，非插件面板时为 null（供图标栏高亮插件图标） */
const activePluginIds = computed(() => {
  const get = (k: keyof ActiveViewState): string | null =>
    activeViews.value[k] === 'wujie-plugin' ? (panelParams.value[k]?.pluginId ?? null) : null
  return {
    left: get('left'),
    right: get('right'),
    bottomLeft: get('bottomLeft'),
    bottomRight: get('bottomRight'),
  }
})

const mainTabState = ref<MainTabState>({
  tabs: [
    { id: 'welcome-page', viewId: 'welcome-page', title: '欢迎' },
  ],
  activeTabId: 'welcome-page',
})

const activeDialogs = ref<DialogInstance[]>([])

// 面板尺寸上下文（usePanelResize 注入用）：视图身份 / preferred 尺寸 / 容器测量
const { getPluginById } = usePluginManager()

/** 面板槽位 → ActiveViewState 槽 key（bottom 合并左右两槽，二者共享一个高度） */
const slotTargetKeys: Record<PanelTarget, Array<keyof ActiveViewState>> = {
  left: ['left'],
  right: ['right'],
  bottom: ['bottomLeft', 'bottomRight'],
}

/** 面板槽 key → 面板槽位（applyViewSize 入参归一） */
const panelSlotOfTargetKey: Record<keyof ActiveViewState, PanelTarget> = {
  left: 'left',
  right: 'right',
  bottomLeft: 'bottom',
  bottomRight: 'bottom',
}

/**
 * 槽位当前活跃视图的尺寸记忆 key：普通视图用 viewId；
 * wujie-plugin 是所有 hosted/url 插件面板共用的 viewId，必须用 params.pluginId
 * 全名区分（否则不同插件的面板尺寸记忆互相串台）
 */
function viewKeyOf(targetKey: keyof ActiveViewState): string | null {
  const viewId = activeViews.value[targetKey]
  if (!viewId) return null
  if (viewId === 'wujie-plugin') {
    const pid = panelParams.value[targetKey]?.pluginId
    return typeof pid === 'string' && pid ? pid : viewId
  }
  return viewId
}

/** 视图 preferred 尺寸：views.json/组件形态插件走 viewRegistry；
 * hosted/url（wujie）视图不在 viewRegistry，按 fullId 查插件仓库清单 */
function preferredSizeOf(viewKey: string): PanelSizeOptions | undefined {
  return viewRegistry.get(viewKey)?.panelSize ?? getPluginById(viewKey)?.manifest.panelSize
}

/** 面板容器测量（打开/重置 clamp 与拖拽上限共用；DOM 未就绪时退回窗口尺寸估算） */
function getPanelContainerSize() {
  const centerArea = document.querySelector('.center-area')
  const centerColumn = document.querySelector('.center-column')
  return {
    width: centerArea ? centerArea.clientWidth : window.innerWidth - 80,
    height: centerColumn ? centerColumn.clientHeight : window.innerHeight,
  }
}

/**
 * 对侧面板占用的布局宽度：仅嵌入式面板占位（悬浮面板覆盖显示不压缩容器可用宽）。
 * 拖拽上限与 applyViewSize clamp 共用（usePanelResize ctx 注入同一实现）。
 */
function getOtherPanelWidth(slot: PanelTarget): number {
  if (slot === 'bottom') return 0
  const other = slot === 'left' ? 'right' : 'left'
  if (!activeViews.value[other] || panelDisplayModes.value[other] === 'floating') return 0
  return other === 'right' ? rightWidth.value : leftWidth.value
}

const {
  leftWidth,
  rightWidth,
  bottomHeight,
  isResizing,
  startResize,
  applyViewSize,
  resetToDefault,
  cleanup: cleanupResize,
} = usePanelResize({
  getSlotViewKeys: (slot) =>
    slotTargetKeys[slot].map(viewKeyOf).filter((k): k is string => k !== null),
  getPreferredSize: preferredSizeOf,
  getContainerSize: getPanelContainerSize,
  getOtherPanelWidth,
})

/** 拖拽开始时获取容器尺寸和对侧面板宽度 */
function handleStartResize(
  panel: PanelTarget,
  startX: number,
  startY: number,
) {
  const { width: containerWidth, height: containerHeight } = getPanelContainerSize()
  startResize(panel, startX, startY, containerWidth, containerHeight, getOtherPanelWidth(panel))
}

let unsubViewAction: (() => void) | null = null
let unsubCmdAction: (() => void) | null = null

const targetKeyMap: Record<string, keyof ActiveViewState> = {
  left: 'left',
  right: 'right',
  'bottom-left': 'bottomLeft',
  'bottom-right': 'bottomRight',
}

/**
 * 面板 params 暂存池（key: `${targetKey}:${viewId}`）：
 * 切换到同位置其他视图时，旧视图 params 被移出槽位但暂存于此；
 * 切回该视图时恢复——否则 project-panel 切走再切回会因 params 丢失
 * （rootPath 为空）而显示空面板。
 */
const stashedPanelParams = ref<Record<string, Record<string, any> | undefined>>({})

/**
 * 当前工作区根（project-panel 的 rootPath）。左槽与 water 会话、Git 等视图共用：
 * 槽位被其他视图占用时，project-panel 的 params 在暂存池——只看槽位 params 会误判
 * "无工作区"，从而跳过未保存确认与项目绑定 tab 的重置（切到新项目后旧文件仍开着）。
 */
function projectRootOf(targetKey: keyof ActiveViewState): string | undefined {
  if (panelParamsViewId.value[targetKey] === 'project-panel') {
    return panelParams.value[targetKey]?.rootPath
  }
  return stashedPanelParams.value[`${targetKey}:project-panel`]?.rootPath
}

function resolveTarget(payload: ViewActionPayload, def: ReturnType<typeof viewRegistry.get>): string {
  if (payload.target) return payload.target
  if (def?.defaultTarget) return def.defaultTarget
  return 'main'
}

function handleViewAction(payload: ViewActionPayload) {
  const def = viewRegistry.get(payload.viewId)
  if (!def) return

  const target = resolveTarget(payload, def)

  if (target === 'dialog') {
    handleDialogAction(payload, def)
  } else if (target === 'main') {
    handleMainTabAction(payload, def)
  } else {
    // 浮点 promise：事件 handler 不等返回（切换项目含未保存确认弹窗，可异步完成）
    void handlePanelAction(payload, def, target)
  }
}

async function handlePanelAction(
  payload: ViewActionPayload,
  def: ReturnType<typeof viewRegistry.get>,
  target: string,
) {
  if (!def) return
  const targetKey = targetKeyMap[target]
  if (!targetKey) return

  const current = activeViews.value[targetKey]

  if (payload.action === 'toggle') {
    // wujie-plugin 是所有 hosted/url 插件面板共用的 viewId：
    // "已激活"须再比对 params.pluginId，否则点击另一插件图标会误判为已激活而收回（而非切换）
    const sameInstance =
      current === payload.viewId &&
      (payload.viewId !== 'wujie-plugin' || panelParams.value[targetKey]?.pluginId === payload.params?.pluginId)
    if (sameInstance) {
      activeViews.value[targetKey] = null
      // 保留 panelParams，再次打开同一视图时能恢复状态
    } else {
      // 切到不同视图：先暂存旧视图 params（切回时恢复，防 project-panel 空白）
      const prevViewId = panelParamsViewId.value[targetKey]
      if (prevViewId && prevViewId !== payload.viewId && panelParams.value[targetKey]) {
        stashedPanelParams.value = {
          ...stashedPanelParams.value,
          [`${targetKey}:${prevViewId}`]: panelParams.value[targetKey],
        }
      }
      activeViews.value[targetKey] = payload.viewId
      // 有新 params 则更新；无 params 时：同一视图保留旧 params（收起后再展开恢复状态），
      // 切到不同视图则从暂存池恢复该视图上次 params（无暂存才视为无参）
      if (payload.params !== undefined) {
        panelParams.value = {
          ...panelParams.value,
          [targetKey]: payload.params ? { ...payload.params } : undefined,
        }
      } else if (panelParamsViewId.value[targetKey] !== payload.viewId) {
        const stashed = stashedPanelParams.value[`${targetKey}:${payload.viewId}`]
        panelParams.value = {
          ...panelParams.value,
          [targetKey]: stashed ? { ...stashed } : undefined,
        }
      }
      panelParamsViewId.value = { ...panelParamsViewId.value, [targetKey]: payload.viewId }
      // 激活/切换视图后应用其目标尺寸（用户 localStorage 记忆 > panelSize 声明 > 默认值）
      applyViewSize(panelSlotOfTargetKey[targetKey])
    }
  } else if (payload.action === 'open') {
    // 切换项目时清理旧的编辑器状态 + 重启 LSP
    if (payload.viewId === 'project-panel' && payload.params?.rootPath) {
      // switchConfirmed 是切换器（useWorkspaceSwitch）与面板打开动作的内部协议字段，
      // 表示调用方已前置完成未保存确认；先读取判定，再从写入面板的 params 中剔除
      const switchConfirmed = payload.params.switchConfirmed === true
      if ('switchConfirmed' in payload.params) {
        const cleaned: Record<string, any> = { ...payload.params }
        delete cleaned.switchConfirmed
        payload.params = cleaned
      }
      // 左槽可能正被其他视图（water 会话、Git 等）占用：此时 project-panel 的 params 在暂存池
      const currentRootPath = projectRootOf(targetKey)
      const newRootPath = payload.params.rootPath
      // ★ 仅当 rootPath 真正变化时才清理 + 重启 LSP（避免打开相同工作区时无谓重启 RA）
      if (currentRootPath !== newRootPath) {
        // 仅在已有旧工作区时才需要重置编辑器（首次打开工作区时状态本就是初始的）
        if (currentRootPath) {
          if (switchConfirmed) {
            // 切换器已前置完成未保存确认（confirmWorkspaceSwitch）：直接执行重置，不再询问
            applyResetForSwitch()
          } else {
            // 选择性重置：仅收起项目绑定 tab，会话/工具 tab 保留；用户取消未保存
            // 确认则中止切换（不更新面板 params，保持原工作区）
            const ok = await resetMainForWorkspaceSwitch()
            if (!ok) return
          }
        }
        // ★ 工作区切换：shutdown 旧 LSP（kill RA 子进程 + 清诊断/markers）后启动新工作区 RA
        //   原 bug：仅切换前端面板 rootPath，未 shutdown/initialize，
        //   导致 RA 仍分析旧工作区（影响切换项目后的 hover/诊断/补全）。
        //   shutdown 对未初始化的 LSP 是幂等空操作；initialize 内部会 getInfo 取新 rootPath。
        //   fire-and-forget：与 handleMainTabAction 模式一致，UI 不阻塞等待 RA 索引。
        handleWorkspaceSwitch()
      }
    }

    activeViews.value[targetKey] = payload.viewId
    // 使用新对象引用确保 Vue 响应式系统能触发子组件更新
    panelParams.value = {
      ...panelParams.value,
      [targetKey]: payload.params ? { ...payload.params } : undefined,
    }
    panelParamsViewId.value = { ...panelParamsViewId.value, [targetKey]: payload.viewId }
    applyViewSize(panelSlotOfTargetKey[targetKey])
  } else if (payload.action === 'close') {
    if (current === payload.viewId) {
      activeViews.value[targetKey] = null
      // 保留 panelParams，再次打开时能恢复状态
    }
  }
}

/**
 * ★ 工作区切换时重启 LSP（修复产品 bug：原实现仅切换前端面板 rootPath，未 shutdown/initialize，
 * 导致 rust-analyzer 仍分析旧工作区）。
 * 阶段5 多语言改造：使用新接口 shutdownAll() + reinitializeAll()。
 * 顺序：先 shutdownAll() 关闭所有 server → 再 reinitializeAll() 重置并按打开文档语言重新初始化。
 * 不在 OpenFolderDialog 内直接调用，因为还需 App.vue 先重置 modelManager / mainTabState。
 */
async function handleWorkspaceSwitch() {
  try {
    await lspClient.shutdownAll()
    await lspClient.reinitializeAll()
  } catch (err) {
    console.error('[App] LSP workspace switch failed:', err)
  }
}

function handleDialogAction(payload: ViewActionPayload, def: ReturnType<typeof viewRegistry.get>) {
  if (!def) return
  const existingIdx = activeDialogs.value.findIndex((d) => d.viewId === payload.viewId)

  if (payload.action === 'toggle') {
    if (existingIdx >= 0) {
      activeDialogs.value.splice(existingIdx, 1)
    } else {
      activeDialogs.value.push({
        id: `${payload.viewId}-${Date.now()}`,
        viewId: payload.viewId,
        params: payload.params,
      })
    }
  } else if (payload.action === 'open') {
    if (def.singleton && existingIdx >= 0) {
      return
    }
    activeDialogs.value.push({
      id: `${payload.viewId}-${Date.now()}`,
      viewId: payload.viewId,
      params: payload.params,
    })
  } else if (payload.action === 'close') {
    if (def.singleton && existingIdx >= 0) {
      activeDialogs.value.splice(existingIdx, 1)
    } else if (!def.singleton) {
      activeDialogs.value = activeDialogs.value.filter((d) => d.viewId !== payload.viewId)
    }
  }
}

function resolveTabId(payload: ViewActionPayload, def: ReturnType<typeof viewRegistry.get>): string {
  if (!def) return `${payload.viewId}-${Date.now()}`
  if (payload.params?.filePath) {
    return `${payload.viewId}:${payload.params.filePath}`
  }
  // AI 会话 tab：按 claudeSessionId 去重（重开同一会话激活已有 tab，而非新建）
  if (payload.params?.claudeSessionId) {
    return `${payload.viewId}:${payload.params.claudeSessionId}`
  }
  // Water 会话 tab：按 waterSessionId 去重（同 claudeSessionId 惯例）
  if (payload.params?.waterSessionId) {
    return `${payload.viewId}:${payload.params.waterSessionId}`
  }
  // 详情 tab：按 detailId 去重（water agent/skill 详情页等——重开同一实体激活已有 tab）
  if (payload.params?.detailId) {
    return `${payload.viewId}:${payload.params.detailId}`
  }
  // 插件 tab：按 pluginId 生成稳定 tabId（singleton 去重；插件卸载时可按插件精确关闭）
  if (payload.params?.pluginId) {
    return `${payload.viewId}:${payload.params.pluginId}`
  }
  if (def.singleton) {
    return payload.viewId
  }
  return `${payload.viewId}-${Date.now()}`
}

async function handleMainTabAction(payload: ViewActionPayload, def: ReturnType<typeof viewRegistry.get>) {
  if (!def) return
  const tabs = mainTabState.value.tabs
  const tabId = resolveTabId(payload, def)
  const existingIdx = tabs.findIndex((t) => t.id === tabId)

  if (payload.action === 'toggle') {
    if (existingIdx >= 0) {
      const existingTabId = tabs[existingIdx].id
      if (mainTabState.value.activeTabId === existingTabId) {
        await closeMainTab(existingTabId)
      } else {
        mainTabState.value.activeTabId = existingTabId
        modelManager.activateTab(existingTabId)
      }
    } else {
      const newTab: MainTab = {
        id: tabId,
        viewId: payload.viewId,
        title: payload.params?.title || def.title,
        params: payload.params,
      }
      tabs.push(newTab)
      mainTabState.value.activeTabId = newTab.id
      try {
        await modelManager.openTab(tabId, payload.viewId, payload.params || {})
      } catch (err) {
        console.error('[App] openTab failed:', err)
        pushNotification('error', `打开失败：${(err as Error).message}`, { title: payload.params?.title || payload.viewId, source: 'main' })
        // 打开失败时移除已添加的标签页，避免空标签残留
        const failedIdx = mainTabState.value.tabs.findIndex((t) => t.id === tabId)
        if (failedIdx >= 0) {
          mainTabState.value.tabs.splice(failedIdx, 1)
        }
        if (mainTabState.value.activeTabId === tabId) {
          mainTabState.value.activeTabId = null
        }
      }
    }
  } else if (payload.action === 'open') {
      if (existingIdx >= 0) {
        const existingTab = tabs[existingIdx]
        if (payload.params) {
          existingTab.params = { ...existingTab.params, ...payload.params }
          // 同步 title（如 AI 会话 renameSession/autoTitle 后重发 open 携带新 title）
          if (payload.params.title) {
            existingTab.title = payload.params.title
          }
        }
        mainTabState.value.activeTabId = existingTab.id
      // 同步合并后的 params 到 modelManager（如搜索结果跳转携带的新 lineNumber），
      // 再 activateTab 切换视图；否则 EditorView 拿到的仍是旧 data
      try {
        await modelManager.openTab(existingTab.id, existingTab.viewId, existingTab.params || {})
      } catch (err) {
        console.error('[App] re-open existing tab failed:', err)
      }
      modelManager.activateTab(existingTab.id)
    } else {
      const newTab: MainTab = {
        id: tabId,
        viewId: payload.viewId,
        title: payload.params?.title || def.title,
        params: payload.params,
      }
      tabs.push(newTab)
      mainTabState.value.activeTabId = newTab.id
      try {
        await modelManager.openTab(tabId, payload.viewId, payload.params || {})
      } catch (err) {
        console.error('[App] openTab failed:', err)
        pushNotification('error', `打开失败：${(err as Error).message}`, { title: payload.params?.title || payload.viewId, source: 'main' })
        const failedIdx = mainTabState.value.tabs.findIndex((t) => t.id === tabId)
        if (failedIdx >= 0) {
          mainTabState.value.tabs.splice(failedIdx, 1)
        }
        if (mainTabState.value.activeTabId === tabId) {
          mainTabState.value.activeTabId = null
        }
      }
    }
  } else if (payload.action === 'close') {
    if (existingIdx >= 0) {
      await closeMainTab(tabs[existingIdx].id)
    }
  }
}

function closeDialog(id: string) {
  activeDialogs.value = activeDialogs.value.filter((d) => d.id !== id)
}

function onUnsavedChoice(choice: UnsavedChoice) {
  if (unsavedDialogState.value.resolve) {
    unsavedDialogState.value.resolve(choice)
  }
  unsavedDialogState.value.visible = false
}

function onExternalChangeChoice(choice: ExternalChangeChoice) {
  if (externalChangeDialogState.value.resolve) {
    externalChangeDialogState.value.resolve(choice)
  }
  externalChangeDialogState.value.visible = false
}

function closeLeftPanel() {
  activeViews.value.left = null
  // 保留 panelParams，再次打开时能恢复状态
}

function closeRightPanel() {
  activeViews.value.right = null
  // 保留 panelParams，再次打开时能恢复状态
}

function closeBottomSide(side: 'left' | 'right') {
  if (side === 'left') {
    activeViews.value.bottomLeft = null
    // 保留 panelParams
  } else {
    activeViews.value.bottomRight = null
    // 保留 panelParams
  }
}

function activateMainTab(tabId: string) {
  mainTabState.value.activeTabId = tabId
  modelManager.activateTab(tabId)
}

async function closeMainTab(tabId: string) {
  try {
    const canClose = await modelManager.closeTab(tabId)
    if (!canClose) return
  } catch (err) {
    console.error('[App] closeTab failed:', err)
    // 关闭过程出错时仍允许移除标签页，避免卡死
  }

  // AI 会话 tab（ai-assistant:{claudeSessionId}）关闭联动：
  // 会话列表橙条熄灭（仅 tab 视图状态；会话进程/绿点不受影响，与"关闭会话"区分）
  if (tabId.startsWith('ai-assistant:')) {
    ai.onTabClosed(tabId.slice('ai-assistant:'.length))
  }
  // Water 会话 tab（water-chat:{waterSessionId}）关闭联动（同 ai-assistant 惯例）
  if (tabId.startsWith('water-chat:')) {
    water.onTabClosed(tabId.slice('water-chat:'.length))
  }

  const idx = mainTabState.value.tabs.findIndex((t) => t.id === tabId)
  if (idx >= 0) {
    mainTabState.value.tabs.splice(idx, 1)
    if (mainTabState.value.activeTabId === tabId) {
      const nextTab = mainTabState.value.tabs[Math.max(0, idx - 1)]
      mainTabState.value.activeTabId = nextTab?.id || null
      if (nextTab) modelManager.activateTab(nextTab.id)
    }
  }
}

// 命令分发：配置驱动（CommandRegistry 按 commands.json 的 handlerType 分发）
async function handleCmdAction(payload: { cmd: string; params?: Record<string, any> }) {
  await executeCommand(payload.cmd, payload.params)
}

// 注册 action 命令处理器（闭包捕获 modelManager / workspaceApi）
// 命令 id 与 commands.json 中 handlerType=action 的条目一一对应
registerHandler('save', async () => {
  // 全局 keydown 路径：焦点不在 Monaco 时由 window 监听器触发。
  // 捕获异常避免静默失败（与 EditorView/MonacoEditor 的 addCommand 回调对齐）。
  try {
    const saved = await modelManager.saveActive()
    if (!saved) {
      console.debug('[App] save command: saveActive returned false (content unchanged or no active tab)')
    }
  } catch (err) {
    console.error('[App] save command failed:', err)
  }
})
registerHandler('save-as', async () => {
  // TODO: 另存为流程
  console.log('save-as not implemented')
})
registerHandler('open-folder', async () => {
  emitViewAction({
    viewId: 'open-folder-dialog',
    action: 'open',
  })
})
// 新建项目（设计 §3.5）：打开 new-project 对话框；创建编排见 useProjectCreate
registerHandler('new-project', () => {
  emitViewAction({
    viewId: 'new-project',
    action: 'open',
  })
})
registerHandler('close-project', async () => {
  console.log('[App] close-project started')
  try {
    // 1. 关闭所有标签页（含未保存确认）
    const allClosed = await modelManager.closeAllTabs()
    console.log('[App] close-project closeAllTabs result:', allClosed)
    if (!allClosed) return // 用户取消了

    // 2+3. 清理 modelManager 状态并重置主标签区到欢迎页（含 tabDataMap 重注册）
    resetMainToWelcome()

    // 4. 重置项目面板（收起左面板回到与启动一致的欢迎页聚焦态，并清除 rootPath）
    activeViews.value = {
      ...activeViews.value,
      left: null,
    }
    panelParams.value = {
      ...panelParams.value,
      left: undefined,
    }
    panelParamsViewId.value = { ...panelParamsViewId.value, left: undefined }

    // 5. 调用后端关闭工作区
    await workspaceApi.close()
    // 6. 关闭 Git 状态（重置 initialized，避免切换工作区时 git.initialize 被幂等守卫跳过）
    await git.shutdown()
    // 7. 清空 AI 会话工作区上下文（会话历史由后端插件持久化，此处仅清前端 rootPath）
    ai.setRootPath('')
    // 7b. 清空 Water 会话工作区上下文（setRootPath('') 内部触发 resetState）
    water.setRootPath('')
    // 8. 清除 lastWorkspaceRootPath，回到欢迎页状态（重连不再自动重开此工作区）
    lastWorkspaceRootPath = null
    // 清除标题栏项目名徽章
    emit('project-name-update', { name: '', rootPath: '' })
    console.log('[App] close-project completed')
  } catch (err) {
    console.error('[App] close-project error:', err)
  }
})
registerHandler('undo', () => {
  modelManager.triggerEditorAction('undo')
})
registerHandler('redo', () => {
  modelManager.triggerEditorAction('redo')
})
registerHandler('find', () => {
  modelManager.triggerEditorAction('actions.find')
})
registerHandler('replace', () => {
  // id 必须与 Monaco 内置一致（findModel.js FIND_IDS.StartFindReplaceAction），
  // 尾部多冒号会使 editor.trigger 静默 no-op（菜单/命令面板/焦点外 Ctrl+H 全失效）
  modelManager.triggerEditorAction('editor.action.startFindReplaceAction')
})
// 剪切/复制/粘贴：转发 Monaco 内置剪贴板 action（web 下粘贴受浏览器剪贴板
// 权限约束，Monaco 内部已处理降级）。三者不注册全局快捷键——原生 Ctrl+X/C/V
// 在 Monaco/输入框/终端各自生效，全局拦截会破坏输入框复制粘贴
registerHandler('cut', () => {
  modelManager.triggerEditorAction('editor.action.clipboardCutAction')
})
registerHandler('copy', () => {
  modelManager.triggerEditorAction('editor.action.clipboardCopyAction')
})
registerHandler('paste', () => {
  modelManager.triggerEditorAction('editor.action.clipboardPasteAction')
})
// 退出：web = 退出登录（吊销 token + 断开，watch isAuthenticated 负责清会话态落登录页）；
// desktop = 退出软件（关窗口，主进程退出触发 bridge.stop()）
registerHandler('quit', async () => {
  if (isDesktopMode()) {
    api.close()
    return
  }
  try {
    await rpcClient.logout()
  } catch (e) {
    console.warn('[App] quit: logout failed:', e)
  }
})
registerHandler('toggle-fullscreen', async () => {
  if (document.fullscreenElement) {
    await document.exitFullscreen()
  } else {
    await document.documentElement.requestFullscreen()
  }
})
// 面板显示模式切换（embedded ↔ floating）：layout 设置域唯一写入路径，
// 视图菜单 / 命令面板与设置页表单共用（单一数据源，config/changed 广播刷新 panelDisplayModes）。
// 失败 toast 可感知——executeCommand 仅 console.error，静默失败会让用户以为切换无效
const panelModeToggle = (slot: 'left' | 'right' | 'bottom') =>
  togglePanelDisplayMode(slot).catch((e) => {
    console.error(`[App] panel.${slot}-mode-toggle failed:`, e)
    pushNotification('error', `切换面板显示模式失败：${(e as Error).message}`, { source: 'layout' })
  })
registerHandler('panel.left-mode-toggle', () => panelModeToggle('left'))
registerHandler('panel.right-mode-toggle', () => panelModeToggle('right'))
registerHandler('panel.bottom-mode-toggle', () => panelModeToggle('bottom'))
// 阅读内容宽度切换（centered ↔ full）：与面板模式切换同构（layout 域唯一写入路径 + 失败 toast）
registerHandler('view.content-width-toggle', () =>
  toggleContentWidthMode().catch((e) => {
    console.error('[App] view.content-width-toggle failed:', e)
    pushNotification('error', `切换阅读内容宽度失败：${(e as Error).message}`, { source: 'layout' })
  }))
// 终端命令（阶段2）：打开/切换终端面板 + 通过事件总线通知 TerminalView 创建/关闭标签
registerHandler('terminal.new', () => {
  emitViewAction({ viewId: 'terminal', action: 'open' })
  // TerminalView 监听 'terminal:new' 事件创建新标签
  emit('terminal:new')
})
registerHandler('terminal.toggle', () => {
  emitViewAction({ viewId: 'terminal', action: 'toggle' })
})
registerHandler('terminal.kill-active', () => {
  // TerminalView 监听 'terminal:kill-active' 事件关闭当前标签
  emit('terminal:kill-active')
})
// phase6：命令面板触发（Ctrl+Shift+P）→ 打开 command-palette（区域由 views.json defaultTarget 决定）
registerHandler('open-command-palette', () => {
  emitViewAction({ viewId: 'command-palette', action: 'open' })
})
// Double Shift → 聚焦顶栏随处搜索框：SearchBox 自治组件订阅 search:focus
// 聚焦并全选已有内容（与 search:reset 同款事件解耦，App 不持有其 DOM）
registerHandler('focus-search-box', () => {
  emit('search:focus')
})
// phase7：打开设置（Ctrl+,）→ 区域由 views.json defaultTarget 决定（默认 main）
registerHandler('open-settings', () => {
  emitViewAction({ viewId: 'settings', action: 'open' })
})
// 阶段8a：打开插件管理面板 → 区域由 views.json defaultTarget 决定（默认 left）
registerHandler('open-plugins', () => {
  emitViewAction({ viewId: 'plugins', action: 'open' })
})

registerHandler('open-system-entities', () => {
  emitViewAction({ viewId: 'system-entities', action: 'open' })
})
// 用户管理 v2：打开用户管理面板 → 区域由 views.json defaultTarget 决定（默认 left）；
// 新建/刷新在面板 headerActions 触发（UserManagementView 经 panel-action 接收）
registerHandler('open-user-management', () => {
  emitViewAction({ viewId: 'user-management', action: 'open' })
})
// 阶段9：测试面板 —— 打开测试面板（区域由 views.json defaultTarget 决定，默认 bottom-left）；
// 实际运行/停止/重跑失败在面板 headerActions 触发（TestView 经 panel-action 接收）
registerHandler('test.run', () => {
  emitViewAction({ viewId: 'test', action: 'open' })
})
registerHandler('open-test-view', () => {
  emitViewAction({ viewId: 'test', action: 'open' })
})

// phase15 editor/tab/context 菜单命令（MainArea tab 操作的命令化包装；
// args 契约 { tabId, viewId, params }，无命中点（命令面板）时回退当前激活 tab——设计 §5 ②）
const tabIdFromArgs = (params?: Record<string, any>): string | null =>
  (params?.args?.tabId as string) ?? mainTabState.value.activeTabId ?? null

registerHandler('closeTab', async (params) => {
  const tabId = tabIdFromArgs(params)
  if (tabId) await closeMainTab(tabId)
})
registerHandler('closeOtherTabs', async (params) => {
  const anchor = tabIdFromArgs(params)
  if (!anchor) return
  // 逐个顺序关闭：每个 dirty tab 的未保存确认（modelManager.closeTab）独立完成
  const others = mainTabState.value.tabs.filter((t) => t.id !== anchor).map((t) => t.id)
  for (const id of others) await closeMainTab(id)
})
registerHandler('closeRightTabs', async (params) => {
  const anchor = tabIdFromArgs(params)
  if (!anchor) return
  const idx = mainTabState.value.tabs.findIndex((t) => t.id === anchor)
  if (idx < 0) return
  const right = mainTabState.value.tabs.slice(idx + 1).map((t) => t.id)
  for (const id of right) await closeMainTab(id)
})
registerHandler('copyTabPath', (params) => {
  const tabId = tabIdFromArgs(params)
  if (!tabId) return
  // 权威路径源是 tabDataMap（editor/预览 tab 才有 filePath；欢迎页等无路径不动作）
  const path = modelManager.tabDataMap.value.get(tabId)?.filePath
  if (path) navigator.clipboard.writeText(path).catch(() => {})
})
// phase15 panel/header/context 菜单命令：按命中 position 走各面板既有关闭链路
// （与头部 × 按钮同一入口；movePanel/toggleMaxPanel 无存量操作，转 TODO 不夹带）
registerHandler('closePanel', (params) => {
  const position = params?.args?.position as string | undefined
  if (position === 'left') closeLeftPanel()
  else if (position === 'right') closeRightPanel()
  else if (position === 'bottomLeft') closeBottomSide('left')
  else if (position === 'bottomRight') closeBottomSide('right')
})

// Double Shift → 聚焦顶栏随处搜索（JetBrains Search Everywhere 同款手势）。
// 检测器只认裸 Shift 且其他按键会打断计时（详见 utils/doubleShift.ts），
// 不影响 Shift 组合键与大写输入；裸 Shift 不会被任何快捷键串匹配，
// 先于视图上下文/全局匹配处理。
const detectDoubleShift = createDoubleShiftDetector(() => executeCommand('focus-search-box'))

function handleKeydown(e: KeyboardEvent) {
  if (detectDoubleShift(e)) {
    e.preventDefault()
    return
  }
  // phase6：优先派发视图上下文快捷键（焦点在终端等视图时由其消费，如 Ctrl+C 复制）
  const focusedViewId = getFocusedViewId()
  if (focusedViewId) {
    const consumed = dispatchViewContextBinding(focusedViewId, e)
    if (consumed) {
      e.preventDefault()
      return
    }
  }
  // 全局命令匹配：查询 useKeybindings 合并表（commands.json 默认 + 用户覆盖）
  const cmd = matchShortcut(e)
  if (cmd) {
    e.preventDefault()
    executeCommand(cmd.id)
  }
}

/**
 * 加载指定工作区（欢迎页"最近工作区"点击时调用）。
 *
 * - 调用 workspace/load 打开后端工作区（restore=true 时后端从 per-workspace state 恢复文档）
 * - 设置项目面板（rootPath）
 * - restore=true 时恢复该工作区上次打开的文件 tabs
 * - 重新初始化 LSP（按打开文档语言）
 *
 * AI/task/git 工作区上下文由 workspace/opened 通知处理器统一注入
 * （覆盖 openFolder 文件夹选择器与 load 最近工作区两条路径，见 onMounted）。
 */
/**
 * 重置主标签区到欢迎页（登出 / close-project / 工作区切换三处共用）。
 *
 * ★ 必须重新注册 welcome-page 并激活：reset() 会清空 tabDataMap，而 MainView 的
 *   activeViewId 由 tabDataMap.get(activeTabId)?.viewId 推导；App.vue onMounted 的
 *   初始 tab 同步只在根组件首次挂载时执行一次（v-else 子树重挂载不会重跑 onMounted），
 *   不注册则 activeViewId=null，主区域显示"没有打开的文档"（欢迎 tab 存在但内容空白）。
 */
function resetMainToWelcome(): void {
  modelManager.reset()
  // AI 会话 tab 视图状态联动：tab 全关 -> 会话列表橙条/选中背景还原（会话进程不受影响）
  ai.clearTabs()
  mainTabState.value = {
    tabs: [{ id: 'welcome-page', viewId: 'welcome-page', title: '欢迎' }],
    activeTabId: 'welcome-page',
  }
  if (!modelManager.tabDataMap.value.has('welcome-page')) {
    modelManager.registerTab('welcome-page', 'welcome-page', {})
  }
  modelManager.activateTab('welcome-page')
}

/**
 * 项目绑定 tab 判定（工作会话模式——切换项目时"跟项目走"的关闭集）：
 * - 文件 tab：params.filePath 存在（editor + md/html/office/image 预览——
 *   openTab 时均向后端登记文档，per-workspace 状态参与恢复）；
 * - 流程 tab：viewId 前缀 flow-（流程数据随 useFlows.setRootPath 清空，
 *   tab 留下只会指向空数据）。
 * 其余（water-chat/ai-assistant/settings/api-docs/plugin-detail/welcome）为
 * 会话/工具型——跨项目保留（会话数据本就跨工作区存活，见 useWater.setRootPath）。
 */
function isProjectBoundTab(tab: MainTab): boolean {
  return !!tab.params?.filePath || tab.viewId === 'editor' || tab.viewId.startsWith('flow-')
}

/**
 * 工作区切换的未保存确认（只询问，不改任何状态）：
 * 无脏的项目绑定 tab 直接 true；有则弹一次确认（原行为为静默丢弃——2026-10-30
 * 拍板改弹确认），用户取消返回 false，调用方应中止切换（保持原工作区不动）。
 */
async function confirmDiscardForSwitch(): Promise<boolean> {
  const closing = mainTabState.value.tabs.filter(isProjectBoundTab)
  const dirtyCount = closing.filter(
    (t) => modelManager.tabDataMap.value.get(t.id)?.modified,
  ).length
  if (dirtyCount > 0) {
    return confirmDialog({
      title: '切换项目',
      message: `${dirtyCount} 个文件有未保存的改动，切换项目后将丢弃。是否继续？`,
      hint: '原项目打开的文件会被记住，切回时可恢复',
      confirmText: '丢弃并切换',
    })
  }
  return true
}

/**
 * 工作区切换的选择性重置（区别 resetMainToWelcome 的整表清空）：
 * 只收起项目绑定 tab（文件/流程），保留会话与工具 tab；welcome 保底激活。
 * （确认与重置拆分后由切换器组合复用——确认前置到 RPC 之前，见 useWorkspaceSwitch）
 */
function applyResetForSwitch(): void {
  const closing = mainTabState.value.tabs.filter(isProjectBoundTab)
  modelManager.resetForWorkspaceSwitch(closing.map((t) => t.id))
  // 保留会话/工具 tab（不调 ai.clearTabs——ai-assistant tab 保留则视图状态联动维持）；
  // welcome 保底（防主区无 tab 空屏，registerTab/activateTab 理由同 resetMainToWelcome）
  const keep = mainTabState.value.tabs.filter((t) => !isProjectBoundTab(t))
  if (!keep.some((t) => t.viewId === 'welcome-page')) {
    keep.push({ id: 'welcome-page', viewId: 'welcome-page', title: '欢迎' })
  }
  mainTabState.value = { tabs: keep, activeTabId: 'welcome-page' }
  if (!modelManager.tabDataMap.value.has('welcome-page')) {
    modelManager.registerTab('welcome-page', 'welcome-page', {})
  }
  modelManager.activateTab('welcome-page')
}

/** 原确认+重置串联（loadWorkspace 等既有路径行为不变） */
async function resetMainForWorkspaceSwitch(): Promise<boolean> {
  const ok = await confirmDiscardForSwitch()
  if (!ok) return false
  applyResetForSwitch()
  return true
}

/**
 * 工作区根路径同域判定：反斜杠统一为 /、去末尾分隔符后比较；
 * 带盘符的路径（如 E:/ 与 e:/）大小写不敏感（Windows 文件系统语义）。
 */
function sameWorkspaceRoot(a: string, b: string): boolean {
  const norm = (p: string): string => {
    let n = p.replace(/\\/g, '/').replace(/\/+$/, '')
    if (/^[a-zA-Z]:/.test(n)) n = n.toLowerCase()
    return n
  }
  return norm(a) === norm(b)
}

/**
 * ★ 可 await 的工作区切换器（设计 §3.4）：注册为模块级单例实现，
 * OpenFolderDialog（打开文件夹）与 useProjectCreate（新建项目）经
 * useWorkspaceSwitch 调用。修复"先切后问"缺陷——未保存确认前置到 RPC 之前。
 */
async function confirmWorkspaceSwitchImpl(targetRoot: string): Promise<boolean> {
  // 当前存在工作区根（project-panel 的 rootPath，含左槽被占时的暂存池），且与目标不同才需要询问
  const currentRootPath = projectRootOf('left')
  if (!currentRootPath) return true
  if (sameWorkspaceRoot(currentRootPath, targetRoot)) return true
  return confirmDiscardForSwitch()
}

registerWorkspaceSwitcher({
  confirm: confirmWorkspaceSwitchImpl,
  async switch(rootPath: string, opts?: { confirmed?: boolean }): Promise<boolean> {
    // 未预先确认时先问（用户取消即中止——此时尚未发任何 RPC，后端状态未动）
    if (opts?.confirmed !== true) {
      const ok = await confirmWorkspaceSwitchImpl(rootPath)
      if (!ok) return false
    }
    // RPC 失败向上抛（前端面板/tab 状态未动，调用方自行展示错误）
    const result = await workspaceApi.openFolder(rootPath)
    // 直接 await 面板打开（handlePanelAction 为 async）：switchConfirmed 跳过重复询问，
    // LSP 重启照旧；切换把活动 tab 置为欢迎页，调用方（如 AI 开 tab）在此之后再动作
    await handlePanelAction(
      {
        viewId: 'project-panel',
        action: 'open',
        target: 'left',
        params: { rootPath: result.rootPath, switchConfirmed: true },
      },
      viewRegistry.get('project-panel'),
      'left',
    )
    return true
  },
})

async function loadWorkspace(rootPath: string, restore: boolean) {
  try {
    // 若当前已有其他工作区打开（如用户从 welcome-page tab 直接切换），先清理旧编辑器状态
    // 避免旧工作区 tabs 与新工作区文档混杂。与 handlePanelAction 切换工作区行为一致。
    const isSwitch = lastWorkspaceRootPath !== null && lastWorkspaceRootPath !== rootPath
    if (isSwitch) {
      // 选择性重置：仅收起项目绑定 tab，会话/工具 tab 保留；用户取消未保存
      // 确认则中止切换（保持原工作区）
      const ok = await resetMainForWorkspaceSwitch()
      if (!ok) return
      await lspClient.shutdownAll()
      // 切换项目时重置搜索单例并广播事件，避免旧工作区结果残留
      await search.reset()
      emit('search:reset')
    }

    const info = await workspaceApi.load(rootPath, restore)
    lastWorkspaceRootPath = info.rootPath

    // 恢复项目面板
    panelParams.value = {
      ...panelParams.value,
      left: { rootPath: info.rootPath },
    }
    panelParamsViewId.value = { ...panelParamsViewId.value, left: 'project-panel' }
    console.log('[App] loadWorkspace set panelParams.left:', info.rootPath)
    activeViews.value = {
      ...activeViews.value,
      left: 'project-panel',
    }

    // 恢复已打开的文档（per-workspace state，仅 restore=true）
    if (restore) {
      const docsResult = await workspaceApi.getOpenDocuments()
      if (docsResult?.documents && docsResult.documents.length > 0) {
        for (const doc of docsResult.documents) {
          const viewId = resolveViewId(doc.path)
          const tabId = `${viewId}:${doc.path}`
          if (mainTabState.value.tabs.find((t) => t.id === tabId)) continue

          const title = doc.path.split(/[\\/]/).pop() || doc.path
          const newTab: MainTab = {
            id: tabId,
            viewId,
            title,
            params: { filePath: doc.path, language: doc.language, title },
          }
          mainTabState.value.tabs.push(newTab)
          mainTabState.value.activeTabId = tabId
          await modelManager.openTab(tabId, viewId, {
            filePath: doc.path,
            language: doc.language,
            title,
          })
        }
      }
    }

    // LSP：按打开文档语言重新初始化（后端工作区已通过 load 打开，getInfo 可取到 rootPath）
    await lspClient.reinitializeAll()
  } catch (err) {
    console.error('[App] loadWorkspace failed:', err)
  }
}

const cssVars = computed(() => {
  const vars: Record<string, string> = {}
  for (const [key, value] of Object.entries(themeConfig.colors)) {
    vars[key] = value
  }
  return vars
})

let unsubFileRenamed: (() => void) | null = null
let unsubWorkspaceOpened: (() => void) | null = null
let unsubWorkspaceLoad: (() => void) | null = null
// phase6：焦点追踪器清理函数（initFocusTracker 返回）
let cleanupFocusTracker: (() => void) | null = null
// phase6：LSP toast 迁移——订阅 lsp-show-message 转 pushNotification（替代 LspMessageToast 内部订阅）
let unsubLspShowMessage: (() => void) | null = null
let unsubTasks: (() => void) | null = null
// 阶段9：测试系统通知订阅（runStarted/caseFinished/output/runFinished）
let unsubTestNotifs: (() => void) | null = null

/**
 * LSP MessageType → NotificationLevel 映射。
 * 1=Error, 2=Warning, 3=Info, 4=Log（Log 降级为 info）。
 * 设计依据：§4.6 lspTypeToLevel。
 */
function lspTypeToLevel(type: number): NotificationLevel {
  switch (type) {
    case 1:
      return 'error'
    case 2:
      return 'warning'
    case 3:
      return 'info'
    case 4:
      return 'info' // Log → info
    default:
      return 'info'
  }
}

function handleFileRenamed({ oldPath, newPath }: { oldPath: string; newPath: string }) {
  const newFileName = newPath.split('/').pop() || newPath
  const oldActive = mainTabState.value.activeTabId
  let newActive = oldActive

  // 按 filePath 匹配所有相关标签（同一文件可能被多个视图打开），保留各自 viewId。
  // 不假设视图类型 —— editor / markdown-preview / html-preview / image-preview 均覆盖。
  const newTabs = mainTabState.value.tabs.map(tab => {
    if (tab.params?.filePath === oldPath) {
      const newTabId = `${tab.viewId}:${newPath}`
      if (tab.id === oldActive) newActive = newTabId
      return {
        ...tab,
        id: newTabId,
        title: newFileName,
        params: { ...tab.params, filePath: newPath, title: newFileName },
      }
    }
    return tab
  })

  mainTabState.value = { ...mainTabState.value, tabs: newTabs, activeTabId: newActive }
}

onMounted(() => {
  // 面板尺寸跨会话恢复：按 槽位:视图 应用目标尺寸
  // （用户 localStorage 记忆 > 视图 panelSize 声明 > 默认值；恒 clamp 到当前容器）
  applyViewSize('left')
  applyViewSize('right')
  applyViewSize('bottom')
  // AI 通知订阅提前注册：titleBar 菜单"新建会话"等"裸 RPC"路径不经过任何 AI 视图，
  // 不提前订阅会错过 ai/onSessionCreated（后端会话创建了但前端不开 tab、不刷新列表）
  ai.ensureSubscribed()
  // 图标栏/状态栏/标题栏用户偏好：等连接就绪后加载一次（此刻 WebSocket 还在 CONNECTING，
  // 直接加载必被 call() 拒绝且无人重试；时序归口见 useBarPrefsBoot）。
  // 失败内部容错为声明默认，不阻塞启动
  loadBarPrefsOnReady()
  // 订阅文件重命名事件
  unsubFileRenamed = on('file-renamed', handleFileRenamed)
  // 订阅欢迎页"加载工作区"事件（点击最近工作区时触发）
  unsubWorkspaceLoad = on('workspace:load', async (payload: { rootPath: string; restore: boolean }) => {
    await loadWorkspace(payload.rootPath, payload.restore)
  })
  // 未公开的设计文档 §4.6 LSP toast 迁移：原 LspMessageToast 内部订阅 lsp-show-message，
  // 现统一通过 useNotifications.push 入队（error 不自动消失，warning 5s，info 4s）。
  // 后端 notification/show 推送由 useNotifications.ts 模块级订阅，无需在此重复。
  unsubLspShowMessage = on(
    'lsp-show-message',
    (payload: { type: 1 | 2 | 3 | 4; message: string; serverName?: string }) => {
      // source 显示具体 server（如 rust-analyzer），通知中心与 toast 均可见消息来源
      pushNotification(lspTypeToLevel(payload.type), payload.message, {
        source: payload.serverName || 'lsp',
      })
    },
  )
  // 订阅 workspace/opened 通知：工作区加载后统一注入 AI/task/git 工作区上下文。
  // 对 openFolder（文件夹选择器）与 load（欢迎页最近工作区）两条路径均生效——
  // 后端在 openFolder/load 成功后广播 workspace/opened，此处据此注入上下文，
  // 避免在 handlePanelAction/loadWorkspace 两处重复维护。
  unsubWorkspaceOpened = rpcClient.onNotification('workspace/opened', (params: any) => {
    const rootPath = params?.rootPath
    if (!rootPath) return
    lastWorkspaceRootPath = rootPath
    // 标题栏项目名徽章：使用后端权威 name（Path::file_name 生成），
    // 禁止前端从文件路径猜测（旧实现取路径第一段，Windows 下显示盘符 "E:"）。
    // rootPath 随行广播：徽标下拉的最近项目列表据此标记当前项目 ✓
    emit('project-name-update', { name: params?.name || '', rootPath })
    // 阶段7：设置当前工作区根路径，使 loadDomain 能读取 private/workspace/{key}/{domain} 覆盖
    // 必须在 ensureAllConfigsLoaded 之前设置，否则 workspace scope 域无法读取工作区覆盖
    settings.currentRootPath.value = rootPath
    ai.setRootPath(rootPath)
    // Water 会话工作区上下文（刻意懒加载：不立即 refreshSessions，由侧栏 onMounted 拉取）
    water.setRootPath(rootPath)
    // listSessions 懒加载：不在打开项目时拉取（冷启动需读全部会话 jsonl 头部做预览，
    // 会话多的项目 + 杀软首读放大 = 数秒 IO 风暴拖慢 workspace/load / LSP 并行请求），
    // 改为 AI 会话侧栏首次挂载时（AiSessionsView onMounted -> refreshSessions）拉取。
    // rootPath 已 setRootPath，挂载时列表立即可用。
    // 未公开的设计文档 §9.2：task/root 改为后端按调用方反查 workspace/getClientWorkspace，前端零注入
    // 阶段10：工作区注入后拉取任务系统三类数据（refresh* 内部容错，失败 warn 不阻塞）
    // setRootPath 先清空跨工作区残留的运行历史（切换项目后任务面板只显示当前项目历史）
    const tasks = useTasks()
    tasks.setRootPath(rootPath)
    tasks.refreshTasks()
    tasks.refreshDags()
    tasks.refreshGeneric()
    // 阶段11：流程面板跟随工作区切换（setRootPath 清跨工作区残留，refresh 按调用方 root 反查）
    const flows = useFlows()
    flows.setRootPath(rootPath)
    flows.refreshFlows()
    flows.refreshRuns()
    // 阶段9：测试面板 —— 重置状态 + test/detect 刷新 runner 徽标
    // （onWorkspaceOpened 内部容错：detect 失败 warn 不阻塞，对齐 useTasks 接线风格）
    useTests().onWorkspaceOpened(rootPath)
    git.initialize(rootPath).catch((e) => console.warn('[App] git.initialize failed:', e))
    // 阶段7：工作区切换后重新加载配置（workspace scope 域现在能读取 private 覆盖）
    // ensureAllConfigsLoaded 幂等：global 域重读无变化，workspace 域会合并 private 覆盖
    ensureAllConfigsLoaded().catch((e) => {
      console.warn('[App] workspace/opened: ensureAllConfigsLoaded failed:', e)
    })
  })
  applyTheme()
  unsubViewAction = onViewAction(handleViewAction)
  unsubCmdAction = onCmdAction(handleCmdAction)
  // 阶段10：任务系统通知订阅（onDagStatusChanged → state.dags；config/changed → 通用任务刷新）
  unsubTasks = useTasks().subscribe()
  // 阶段9：测试系统通知订阅（runStarted/caseFinished/output/runFinished → useTests 单例状态）
  unsubTestNotifs = useTests().subscribe()
  window.addEventListener('keydown', handleKeydown)
  // phase6：初始化焦点追踪器（基于 data-view-id 追踪焦点归属视图）
  cleanupFocusTracker = initFocusTracker()

  // 同步 App 初始标签状态到 modelManager，确保 welcome-page 等初始 tab 正确显示
  for (const tab of mainTabState.value.tabs) {
    if (!modelManager.tabDataMap.value.has(tab.id)) {
      modelManager.registerTab(tab.id, tab.viewId, tab.params || {})
    }
  }
  if (mainTabState.value.activeTabId) {
    modelManager.activateTab(mainTabState.value.activeTabId)
  }

  // 初始化插件系统
  const { initPlugins } = usePluginManager()
  initPlugins([])

  // 绑定 LSP 事件订阅（文档同步 / 诊断 / 状态），仅绑定一次
  lspClient.bindEvents()
})

// 登出（web 模式标题栏 X -> api.close -> disconnect -> isAuthenticated=false）：
// 清除上一账号的会话 UI 状态，避免换账号登录后残留旧 tab（内容空）。
// isAuthenticated 在 WS 掉线时被刻意保留（onclose 不清），此 watch 仅在显式登出时触发。
// 后端工作区无需显式关闭：连接断开后 client/disconnected 自动退订（per-rootPath teardown）。
watch(() => authState.isAuthenticated, (authed) => {
  if (authed) return
  resetMainToWelcome()
  // 左面板跟随工作区生命周期收起（与启动默认一致）；结构/终端等工具面板保留用户开关状态
  activeViews.value = { ...activeViews.value, left: null }
  panelParams.value = { ...panelParams.value, left: undefined }
  panelParamsViewId.value = { ...panelParamsViewId.value, left: undefined }
  lastWorkspaceRootPath = null
  // 清空 AI 模块级单例状态（会话列表/消息/生成态）：模块级 ref 跨登录存活，
  // 仅清 rootPath 会让重登后残留上次的会话列表与对话内容（换账号泄漏感）
  ai.resetState()
  // 回未认证态（登出/被顶替/重连放弃）时复位重连 toast 挂起标志，防下次登录误报"已恢复"
  reconnectPending = false
  emit('project-name-update', { name: '', rootPath: '' })
  console.log('[App] logout: session state reset')
})

// 连接状态变化 toast 提示（横幅呈现持续状态，toast 呈现瞬时事件）：
// 断开 → warning；重连 re-authorize 完成（isReady 回升）→ success。
// 用 isReady 而非 isConnected 判定恢复：onopen 瞬间 re-authorize 尚未完成，
// 若 re-auth 失败会落登录页，避免误报"已恢复"。
let reconnectPending = false
watch(
  () => authState.isConnected,
  (connected, prev) => {
    if (prev === true && !connected && authState.isAuthenticated) {
      reconnectPending = true
      pushNotification('warning', '与后端服务的连接已断开，正在自动重连…', { source: '连接' })
    }
  },
)
watch(
  () => authState.isReady,
  (ready) => {
    if (ready && reconnectPending) {
      reconnectPending = false
      pushNotification('success', '已恢复与后端服务的连接', { source: '连接' })
    }
  },
)

// 上下文键持续键接线（phase15 15A，未公开的设计文档 §2.4/§3）：
//   tabCount —— tab 增删（离散状态变化，满足 D4 性能纪律②：禁止挂高频事件）
//   connected —— 连接状态
//   isFullscreen —— 浏览器全屏态（菜单"全屏"项 checked 表达式求值输入）
// immediate：键从初始就存在（避免「首次变更前 undefined」的脆弱语义）
watch(() => mainTabState.value.tabs.length, (n) => setContext('tabCount', n), { immediate: true })
watch(() => authState.isConnected, (v) => setContext('connected', v), { immediate: true })

// isFullscreen：fullscreenchange 离散事件（非高频），监听器随组件生命周期装卸
function onFullscreenChange() {
  setContext('isFullscreen', document.fullscreenElement !== null)
}
onMounted(() => window.addEventListener('fullscreenchange', onFullscreenChange))
onUnmounted(() => window.removeEventListener('fullscreenchange', onFullscreenChange))

// 登录成功或重连 re-authorize 成功后初始化 IDE（用 isReady 而非 isAuthenticated：
// 重连时 isAuthenticated 保留但连接未重新授权，用 isReady 才能确保只在 re-authorize 完成后触发）
//
// ★ 启动/重连后**不**自动恢复工作区：显示欢迎页，由用户显式选择工作区
//   （修复"启动自动恢复卡死工作区导致死循环"问题）。
//   仅当重连前已有打开的工作区（lastWorkspaceRootPath）时，在后端重新打开它
//   （不恢复文档，前端 tabs 已保留），以恢复文件监听/LSP/Git 等后端上下文。
watch(
  () => ({ connected: authState.isConnected, ready: authState.isReady }),
  async (current, previous) => {
    const ready = current.connected && current.ready
    const wasReady = previous?.connected && previous?.ready
    if (ready && !wasReady) {
      // language-registry：先于工作区 reload / LSP reinitialize 加载语言注册表
      // （model 创建的语言推断、reinitializeAll 的语言清单都依赖它；失败退化内置表不阻塞）
      try {
        await loadLanguageRegistry()
      } catch (e) {
        console.warn('[App] loadLanguageRegistry failed:', e)
      }
      if (lastWorkspaceRootPath) {
        console.log('[App] ready: reloading last workspace', lastWorkspaceRootPath)
        try {
          // restore=false：前端 tabs 已保留，不重复恢复文档
          await workspaceApi.load(lastWorkspaceRootPath, false)
        } catch (e) {
          console.warn('[App] reconnect: reload workspace failed:', e)
        }
      } else {
        console.log('[App] ready: no workspace, showing welcome page')
      }
      // LSP：首次连接或重连时 reinitializeAll（重置握手 + 按打开文档语言重新初始化，陷阱2/M4）
      // 阶段5 多语言改造：reinitializeAll() 会重置所有语言并按当前打开文档语言集合初始化
      await lspClient.reinitializeAll()
      // Git：与 LSP 并行初始化（#core-git 独立探测仓库，非仓库不报错）
      if (lastWorkspaceRootPath) {
        await git.initialize(lastWorkspaceRootPath)
      }
      // water 重连对账：会话列表/待审批补拉 + generating 校准（turnStatus 仅 sessionId
      // 查询）+ 已开会话时间线按账本重建。断连期间 QoS-0 事件已丢（后端存活时 turn
      // 照跑完/重启时终止），账本是唯一权威；首登无工作区时 reconcile 内部自跳过
      water.reconcile().catch((e) => console.warn('[App] water reconcile failed:', e))
      // 阶段7：统一配置系统初始化（替代分散的 ensureBuiltinKeybindings + loadKeybindings）
      // 时序约束：initConfigChangedDispatch 必须先于 ensureAllConfigsLoaded，
      // 否则 ensure 首次 set DEFAULT(shared) 触发的 config/changed 广播无人接收。
      // initConfigChangedDispatch 幂等（dispatchInited 守卫），重连不会重复注册。
      initConfigChangedDispatch()
      // ensureAllConfigsLoaded：聚合各域 ensure + load + apply
      // - A 类注册表域（editor/keybindings/default/appearance/terminal/lsp）：ensure DEFAULT + load 三层合并 + apply
      // - B 类前缀路由（snippets/tokenizers）由下方 initSnippets/loadTokenizers 独立处理
      // 失败不阻塞主流程（单域失败 try-catch 隔离，console.warn 不影响其他域）
      ensureAllConfigsLoaded().catch((e) => {
        console.warn('[App] ensureAllConfigsLoaded failed:', e)
      })
      // 初始化 snippet 系统：预置默认 snippet + 注册 Monaco Provider（B 类前缀路由）
      // 失败不阻塞主流程（snippet 不可用时 LSP 补全仍可用）
      initSnippets().catch((e) => {
        console.warn('[App] initSnippets failed:', e)
      })
      // 语法高亮配置化：预置默认 tokenizer + 注册（B 类前缀路由，与 initSnippets 同路径、同语义，失败不阻塞）
      loadTokenizers().catch((e) => {
        console.warn('[App] loadTokenizers failed:', e)
      })
      // 阶段8a：注册后端插件 ui 贡献（views/commands/titleBar/iconBar）+ 刷新插件管理列表，失败不阻塞主流程
      const { registerBackendPluginContributions } = usePluginManager()
      registerBackendPluginContributions().catch((e) => console.warn('[App] registerBackendPluginContributions failed:', e))
      usePlugins().refresh().catch((e) => console.warn('[App] plugin list refresh failed:', e))
    } else if (!ready && wasReady) {
      // 断开连接：重置本地 LSP/Git 状态（rpc 已断，shutdownAll 调用会静默失败后重置）
      // 阶段5 多语言改造：shutdownAll() 关闭所有语言的 server
      await lspClient.shutdownAll()
      await git.shutdown()
    }
  },
  { immediate: true },
)

onUnmounted(() => {
  // 注销工作区切换器（防单例跨 App 实例残留——热重载/测试多实例场景）
  registerWorkspaceSwitcher(null)
  if (unsubFileRenamed) unsubFileRenamed()
  if (unsubWorkspaceOpened) unsubWorkspaceOpened()
  if (unsubWorkspaceLoad) unsubWorkspaceLoad()
  if (unsubLspShowMessage) unsubLspShowMessage()
  if (unsubViewAction) unsubViewAction()
  if (unsubCmdAction) unsubCmdAction()
  if (unsubTasks) unsubTasks()
  if (unsubTestNotifs) unsubTestNotifs()
  if (cleanupFocusTracker) cleanupFocusTracker()
  window.removeEventListener('keydown', handleKeydown)
  cleanupResize()
})
</script>

<style scoped>
.app {
  height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-family: 'Segoe UI', 'SF Pro Display', -apple-system, sans-serif;
  font-size: 13px;
  user-select: none;
  background: var(--bg-darkest);
  color: var(--text-primary);
}

.main-content {
  display: flex;
  flex: 1;
  overflow: hidden;
}

/* 断线提示横幅：标题栏下方通栏，warning 色系 */
.connection-banner {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 28px;
  flex-shrink: 0;
  font-size: 12px;
  color: #f0a13c;
  background: rgba(201, 122, 46, 0.16);
  border-bottom: 1px solid var(--accent-orange, #c97a2e);
}

.banner-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent-orange, #c97a2e);
  animation: banner-pulse 1.2s infinite;
}

@keyframes banner-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.3; }
}

.center-column {
  flex: 1;
  display: flex;
  flex-direction: column;
  background: var(--bg-dark);
  min-width: 0;
  overflow: hidden;
  /* 悬浮模式底部面板的绝对定位基准 */
  position: relative;
}

.center-area {
  flex: 1;
  display: flex;
  overflow: hidden;
  /* 悬浮模式左/右面板的绝对定位基准 */
  position: relative;
}
</style>
