"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
/**
 * 通过 contextBridge 向渲染进程暴露最小化 API。
 *
 * 主进程通过 webPreferences.additionalArguments 传参，
 * preload 从 process.argv 解析出来（Electron 会把这些参数追加到渲染进程 argv）。
 */
function readArg(name) {
    const prefix = `--melon-${name}=`;
    const found = process.argv.find((a) => a.startsWith(prefix));
    return found ? found.slice(prefix.length) : null;
}
const wsUrl = readArg('ws-url') || 'ws://127.0.0.1:9001';
const skipAuth = readArg('skip-auth') === '1';
electron_1.contextBridge.exposeInMainWorld('melon', {
    // 后端 WebSocket 地址：生产模式连 stdio 桥接的随机端口，dev 模式连 9001
    wsUrl,
    // 标识当前运行在桌面壳内
    isDesktop: true,
    // 生产模式（stdio 桥接）：后端无鉴权，前端跳过 client/authorize
    skipAuth,
    // 窗口控制：通过 IPC 转发到主进程操作原生 BrowserWindow
    window: {
        minimize: () => electron_1.ipcRenderer.invoke('window:minimize'),
        maximize: () => electron_1.ipcRenderer.invoke('window:maximize'),
        close: () => electron_1.ipcRenderer.invoke('window:close'),
        isMaximized: () => electron_1.ipcRenderer.invoke('window:is-maximized'),
        // 监听主进程推送的 maximize/unmaximize 状态变化
        onMaximizeChanged: (callback) => {
            const handler = (_e, isMaximized) => callback(isMaximized);
            electron_1.ipcRenderer.on('window:maximize-changed', handler);
            // 返回取消订阅函数
            return () => electron_1.ipcRenderer.removeListener('window:maximize-changed', handler);
        },
    },
});
//# sourceMappingURL=preload.js.map