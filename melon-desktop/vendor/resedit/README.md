# vendored resedit

内置 [resedit@3.1.0](https://www.npmjs.com/package/resedit)（MIT）及其唯一依赖
[pe-library@2.0.1](https://www.npmjs.com/package/pe-library)（MIT），源仓库
分别为 https://github.com/jet2jet/resedit-js 与 https://github.com/jet2jet/pe-library 。
仅保留运行所需文件（package.json / LICENSE / README.md / dist / cjs），
LICENSE 见各自包目录内。

用途：electron-builder 的 afterPack 钩子（`../afterpack.js`）用它改写主 exe 的
版本资源（FileDescription / ProductName 等），使任务管理器显示进程名 Melon
而不是 Electron。

为何 vendor 而不用 npm 依赖 / electron-builder 内置 rcedit：

- electron-builder 内置 rcedit 需要 app-builder 下载 winCodeSign 工具包，
  其托管在 GitHub Releases（本环境不可达），且压缩包含 macOS 符号链接，
  非管理员 Windows 解压会失败；
- rcedit（含 winCodeSign 自带版本）在本机对大 exe 调用 Windows
  EndUpdateResource API 始终报 "Unable to commit changes"（小 exe 正常）；
  resedit 纯 JS 直接读写文件，无此问题；
- 直接内置源码使打包流程完全离线、确定，不依赖 npm install 时网络。

若日后升级：`npm pack resedit pe-library` 解包到 node_modules 布局替换
`node_modules/resedit` 与 `node_modules/pe-library` 即可（无其它依赖）。
