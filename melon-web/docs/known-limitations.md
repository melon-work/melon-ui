# 已知限制（Known Limitations）

本文件记录前端 `melon-web` 已知但尚未修复的设计限制,便于开发者与 AI agent 协作时避免踩坑或重复诊断。

## 1. Tab 复用不重新传 params

**状态**:未修复(2026-08-07 记录)

**现象**:`App.vue` 的 `resolveTabId` 按 `viewId:filePath` 去重,同文件二次打开只激活已有 tab,**不会重新传递 params**。

**影响**:
- 内容搜索从 `.md` 文件二次跳入(已打开过同文件 tab 时):新传入的 `lineNumber` 不会生效,无法跳到新行。
- 类似地,任何依赖 params 变化触发副作用的视图(如 markdown-preview 的跳行)在 tab 复用场景下都会失效。

**涉及代码**:
- `src/App.vue` 第 341-354 行 `resolveTabId`(按 `viewId:filePath` 生成 tab id)
- `src/App.vue` 第 356-436 行 `handleMainTabAction`:命中已有 tab 时只 activate,不更新 params
- `src/composables/useModelManager.ts` `openTab`:无 params 更新 API

**彻底解决方案(未实施)**:
1. 在 `modelManager` 增加 `tabParamsUpdate` 事件或 `updateTabParams(tabId, params)` API
2. `handleMainTabAction` 在命中已有 tab 时,若新 params 与旧 params 不等价(如 `lineNumber` 变化),调用 `updateTabParams` 通知视图
3. 视图(如 MarkdownPreview)订阅自身 tab 的 params 变化,响应 `lineNumber` 更新跳行

**当前权宜处理**:接受该限制,markdown-preview 的 `lineNumber` 跳行仅在首次打开 tab 时生效。

---

## 维护约定

- 新增限制时按上面格式记录:**状态** / **现象** / **影响** / **涉及代码** / **解决方案(若已有思路)** / **当前权宜处理**
- 限制修复后,将本节状态改为"已修复",并保留一段时间的说明(便于回溯),或直接删除
- 涉及代码路径用相对 `melon-web/` 的相对路径,行号可能随代码变更漂移,请同时标注函数名
