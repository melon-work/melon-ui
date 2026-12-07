# test-tasks-project（阶段10 任务系统 fixture）

预置 `.melon/tasks/*.json` 的 echo 链工作区，供阶段10 真实后端验证使用
（`tmp/task-13-verify-real.js` 经 WS RPC 对其 setWorkspaceRoot + task/run）。

## 任务拓扑

```text
echo-a (无依赖)  ◄── echo-b  ◄── echo-c（运行入口，闭包 = 全链）
```

- 每个任务为 `cmd /c echo X-OK`（Windows 下秒退，退出码 0）
- 一文件一任务（对齐 #core-task 目录扫描约定）；`dependsOn` 为 camelCase（后端 serde rename_all）
- 仅用于运行验证，**不要**对其做 task/import（会写入 .melon/tasks 污染 fixture）
