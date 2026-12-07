/**
 * "定位到当前文件"（项目面板标题栏按钮）的纯路径逻辑，供 ProjectPanel 使用。
 * 独立成模块以便单元测试（ProjectPanel 本体重依赖 Monaco/RPC，不便直接挂测）。
 */

/** 统一路径分隔符为 / 并去尾部斜杠（比较用，与 ProjectPanel.normalizeFsPath 同规则） */
function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '')
}

/**
 * 判断 path 是否严格位于 root 之下（不含 root 自身）。
 * 大小写不敏感（Windows 盘符/目录名大小写不稳定，同 remapEventPath 的比较策略）；
 * 分隔符归一后做前缀比较。
 */
export function isPathUnderRoot(path: string, root: string): boolean {
  const p = normalizePath(path).toLowerCase()
  const r = normalizePath(root).toLowerCase()
  return p.startsWith(r + '/')
}

/**
 * 收集 target（文件路径）的祖先目录路径集合，供 expandPaths 展开到父目录。
 * 含 root 自身：expandPaths 只对集合内的节点递归子级（与 collectExpandedPaths
 * 往返的隐含契约一致——根必须入集合，否则不向下走），根节点重复展开无副作用
 * （loadRoot 后恒为 expanded+loaded）。
 *
 * 返回路径必须落在「树路径空间」：树节点路径 = rootPath 原样 + '/' 拼接
 * （buildNodes 的 `${parentPath}/${name}`，根下各级都以 '/' 分隔），因此
 * 根条目用 root 原样拼写、根下目录 = root 原样 + '/' + target 归一段拼接。
 * 不能保留 target 的原始拼写：rootPath 可能含 '\'（如最近列表透传的
 * 'E:\ws\melon'），normalizePath 会把 target 归一成纯 '/' 形式，与树节点的
 * 混合分隔符拼写精确匹配失败 → expandPaths 在根节点就中断、子目录永不加载
 * （定位到当前文件报"文件树中未找到"的根因）。
 */
export function collectAncestorDirs(target: string, root: string): Set<string> {
  const dirs = new Set<string>()
  if (!root) return dirs
  const rootNorm = normalizePath(root).toLowerCase()
  const segs = normalizePath(target).split('/')
  const rootDepth = normalizePath(root).split('/').length
  // target 须严格位于 root 之下（调用方 isPathUnderRoot 已保证，此处防御）：
  // 归一后前 rootDepth 段须与 root 一致，否则返回空集合（root 外无祖先）
  if (segs.length <= rootDepth) return dirs
  if (normalizePath(segs.slice(0, rootDepth).join('/')).toLowerCase() !== rootNorm) return dirs
  // 根自身入集合（拼写 = rootPath 原样，与树根节点 path 精确一致）
  dirs.add(root)
  // 根下祖先目录：root 原样 + '/' + target 的归一段（去掉文件名自身，
  // i < segs.length - 1），与 buildNodes 的父链拼接规则逐字符一致
  for (let i = rootDepth; i < segs.length - 1; i++) {
    dirs.add(root + '/' + segs.slice(rootDepth, i + 1).join('/'))
  }
  return dirs
}

/**
 * 宽松查找节点：归一（分隔符统一 + 折叠连续斜杠 + 去尾斜杠 + 小写）后比较，
 * 返回命中的原节点（调用方应使用返回节点的 path 做高亮/DOM 查询——那是树
 * 空间的真实拼写）。locate 流程的最终命中用它而非精确 findNode：target 虽经
 * remapEventPath 归到树路径空间，但根下各段拼写来自标签页路径的来源
 * （树点击/会话恢复/后端事件），与 readDir 产物的磁盘真实名称可能存在大小写
 * 漂移；Windows 文件系统大小写不敏感，按归一匹配更符合语义。
 */
export function findNodeLoose<T extends { path: string; children?: T[] }>(
  nodes: T[],
  path: string,
): T | null {
  const norm = (p: string): string =>
    normalizePath(p).replace(/\/{2,}/g, '/').toLowerCase()
  const wanted = norm(path)
  for (const node of nodes) {
    if (norm(node.path) === wanted) return node
    if (node.children) {
      const found = findNodeLoose(node.children, path)
      if (found) return found
    }
  }
  return null
}
