import { describe, it, expect } from 'vitest'
import { isPathUnderRoot, collectAncestorDirs, findNodeLoose } from '../locate'

const ROOT = 'E:/ws/melon'

describe('isPathUnderRoot', () => {
  it('accepts path strictly under root', () => {
    expect(isPathUnderRoot('E:/ws/melon/src/App.vue', ROOT)).toBe(true)
  })

  it('rejects root itself', () => {
    expect(isPathUnderRoot(ROOT, ROOT)).toBe(false)
    expect(isPathUnderRoot('E:/ws/melon/', ROOT)).toBe(false)
  })

  it('rejects sibling / outside path', () => {
    expect(isPathUnderRoot('E:/ws/melon-other/file.ts', ROOT)).toBe(false)
    expect(isPathUnderRoot('D:/other/file.ts', ROOT)).toBe(false)
  })

  it('is case-insensitive and separator-normalized (Windows)', () => {
    expect(isPathUnderRoot('e:/WS/Melon\\src\\App.vue', 'e:/ws/melon/')).toBe(true)
  })
})

describe('collectAncestorDirs', () => {
  it('collects ancestor dirs at-or-under root, excluding the file itself', () => {
    // 含 root 自身：expandPaths 只对集合内节点递归子级，根不入集合则不向下走
    const dirs = collectAncestorDirs('E:/ws/melon/src/views/App.vue', ROOT)
    expect([...dirs].sort()).toEqual([
      'E:/ws/melon',
      'E:/ws/melon/src',
      'E:/ws/melon/src/views',
    ].sort())
  })

  it('returns root only for file directly under root', () => {
    expect([...collectAncestorDirs('E:/ws/melon/README.md', ROOT)]).toEqual([ROOT])
  })

  it('returns empty set for path outside root', () => {
    expect(collectAncestorDirs('D:/other/a/b/file.ts', ROOT).size).toBe(0)
    // root 外（同盘兄弟目录/异盘）在反斜杠 root 下同样返回空集合
    expect(collectAncestorDirs('E:\\ws\\melon-other\\a.ts', 'E:\\ws\\melon').size).toBe(0)
    expect(collectAncestorDirs('F:/learn/rust/learn1/src/a.rs', 'E:\\ws\\melon').size).toBe(0)
  })

  it('normalizes backslash-separated paths', () => {
    const dirs = collectAncestorDirs('E:\\ws\\melon\\src\\main.rs', ROOT)
    expect([...dirs].sort()).toEqual(['E:/ws/melon', 'E:/ws/melon/src'].sort())
  })

  it('emits tree-space paths for backslash roots (回归：rootPath 含反斜杠时定位失败)', () => {
    // 树节点路径 = rootPath 原样 + '/' 拼接（buildNodes 的 `${parentPath}/${name}`）：
    // 根条目须保留 '\' 原样拼写、根下目录用 '/'，expandPaths 按 node.path
    // 精确匹配才能命中；此前的实现把 target 整体归一成 '/' 形式，根节点
    // 失配 → 不向下递归 → 子目录永不加载 → "文件树中未找到该文件"。
    const dirs = collectAncestorDirs('E:\\ws\\melon/src/views/App.vue', 'E:\\ws\\melon')
    expect([...dirs].sort()).toEqual([
      'E:\\ws\\melon',
      'E:\\ws\\melon/src',
      'E:\\ws\\melon/src/views',
    ].sort())
  })

  it('keeps root spelling but target segments below root (大小写漂移由宽松查找兜底)', () => {
    const dirs = collectAncestorDirs('E:/WS/Melon/SRC/App.vue', 'E:/ws/melon')
    expect([...dirs].sort()).toEqual(['E:/ws/melon', 'E:/ws/melon/SRC'].sort())
  })

  it('handles the real-world desktop case (最近列表透传的反斜杠 rootPath)', () => {
    // 桌面端实录：欢迎页最近项目的 rootPath 原样透传（Windows 反斜杠形态），
    // 标签页路径 = 树空间混合分隔符形态
    const dirs = collectAncestorDirs('E:\\ws\\melon/melon-ui/melon-web/src/api/client.ts', 'E:\\ws\\melon')
    expect([...dirs].sort()).toEqual([
      'E:\\ws\\melon',
      'E:\\ws\\melon/melon-ui',
      'E:\\ws\\melon/melon-ui/melon-web',
      'E:\\ws\\melon/melon-ui/melon-web/src',
      'E:\\ws\\melon/melon-ui/melon-web/src/api',
    ].sort())
  })
})

describe('findNodeLoose', () => {
  interface N { path: string; children?: N[] }
  const tree: N[] = [
    {
      path: 'E:\\ws\\melon',
      children: [
        {
          path: 'E:\\ws\\melon/src',
          children: [
            { path: 'E:\\ws\\melon/src/App.vue' },
            { path: 'E:\\ws\\melon/src/Src2', children: [{ path: 'E:\\ws\\melon/src/Src2/a.ts' }] },
          ],
        },
        { path: 'E:\\ws\\melon/README.md' },
      ],
    },
  ]

  it('hits exact tree-space (mixed separator) paths', () => {
    expect(findNodeLoose(tree, 'E:\\ws\\melon/src/App.vue')?.path).toBe('E:\\ws\\melon/src/App.vue')
  })

  it('hits across separator and case drift, returning the original node', () => {
    expect(findNodeLoose(tree, 'e:/WS/Melon/SRC/app.VUE')?.path).toBe('E:\\ws\\melon/src/App.vue')
  })

  it('collapses duplicate slashes (trailing-slash roots)', () => {
    expect(findNodeLoose(tree, 'E:/ws//melon/src/App.vue')?.path).toBe('E:\\ws\\melon/src/App.vue')
  })

  it('returns null when nothing matches', () => {
    expect(findNodeLoose(tree, 'E:/ws/melon/missing.ts')).toBeNull()
    expect(findNodeLoose(tree, 'E:/other/file.ts')).toBeNull()
  })
})
