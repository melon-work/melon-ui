// electron-builder afterPack 钩子：用 vendor/resedit 改写主 exe 的图标与版本资源。
//
// 背景：signAndEditExecutable 保持 false（electron-builder 内置 rcedit 依赖
// app-builder 下载 winCodeSign 工具包，本环境不可用），exe 因此保留 Electron
// 默认元数据与默认图标。本钩子在打包完成后：
//   1. 把图标组整体替换为 build/icon.ico 各帧（资源管理器/任务栏/窗口显示西瓜）
//   2. 把 FileDescription/ProductName 等写为 productName（Melon），使进程名正确显示
//
// resedit 是纯 JS 的 PE 资源编辑库（vendor 目录内置，见 vendor/resedit/README.md），
// 直接读写文件、不走 Windows UpdateResource API——本机实测 rcedit（含
// electron-builder winCodeSign 自带版本）对大 exe 调 EndUpdateResource 始终
// 报 "Unable to commit changes"，resedit 无此问题。
const fs = require('fs')
const path = require('path')
const { pathToFileURL } = require('url')

module.exports = async (context) => {
  if (context.electronPlatformName !== 'win32') return

  const appInfo = context.packager.appInfo
  const exePath = path.join(context.appOutDir, `${appInfo.productFilename}.exe`)

  const reseditEntry = pathToFileURL(
    path.join(__dirname, 'vendor', 'resedit', 'node_modules', 'resedit', 'dist', 'index.js'),
  ).href
  const { NtExecutable, NtExecutableResource, Resource, Data } = await import(reseditEntry)

  const exe = NtExecutable.from(fs.readFileSync(exePath))
  const res = NtExecutableResource.from(exe)

  // 图标：沿用 exe 自带图标组的 id/lang 整组替换（replaceIconsForResource 内部
  // 会替换组条目并清理不再引用的旧 RT_ICON 帧）。Electron exe 固定自带图标组，
  // 缺失视为异常终止，避免产出图标残缺的包。
  const iconPath = path.join(__dirname, 'build', 'icon.ico')
  const iconFile = Data.IconFile.from(new Uint8Array(fs.readFileSync(iconPath)))
  const iconGroups = Resource.IconGroupEntry.fromEntries(res.entries)
  if (iconGroups.length === 0) {
    throw new Error(`no icon group resource found in ${exePath}`)
  }
  Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    iconGroups[0].id,
    iconGroups[0].lang,
    iconFile.icons.map((i) => i.data),
  )

  const viList = Resource.VersionInfo.fromEntries(res.entries)
  if (viList.length === 0) {
    throw new Error(`no VERSIONINFO resource found in ${exePath}`)
  }

  // 1033 = en-US（与 Electron 自带版本资源语言一致），1200 = UTF-16 codepage
  const vi = viList[0]
  vi.setFileVersion(appInfo.version, 1033)
  vi.setProductVersion(appInfo.version, 1033)
  vi.setStringValues(
    { lang: 1033, codepage: 1200 },
    {
      FileDescription: appInfo.productName,
      ProductName: appInfo.productName,
      InternalName: appInfo.productFilename,
      OriginalFilename: `${appInfo.productFilename}.exe`,
    },
  )
  vi.outputToResourceEntries(res.entries)
  res.outputResource(exe)
  fs.writeFileSync(exePath, Buffer.from(exe.generate()))
}
