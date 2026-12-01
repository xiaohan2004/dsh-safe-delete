# 文件回收站设计

当前 JavaScript 版在 DSH 会话内提供删除守卫和回收站工具。共享同一个 `trashDir` 的会话共用一份归档与元数据。恢复时会重新检查当前工作区边界。

## DSH 接入

- `package.json` 声明 Host、Web Client、语言包和 bundle 补丁的入口。DSH 加载 `cordis.patch.yml` 时挂载 `local-safe-delete`。
- `host.js` 从 DSH 运行时解析官方模块。桌面端优先使用 `app.asar` 内的模块。命令行入口等位置也可作为解析起点。
- `index.js` 定义配置、注册工具守卫、提示模型使用回收站，并通过 DSH 的会话、工作目录、沙箱和审批服务执行操作。
- `client.js` 为插件页和设置页注册同一套路径表单。通过 DSH 的 `configForms` 保存 `trashDir`，后续工具调用直接读取更新后的值。

## 回收、恢复与清理

1. `safe_delete` 以当前工作目录解析相对路径，并按工作区根目录校验路径。它同时拒绝工作区根目录、磁盘根目录，以及会包含、触及回收站的路径。
2. 写操作使用 `local-entries/operations` 对应的文件锁。回收时先写临时元数据，再将记录重命名为 `local-entries/<UUID>.json`，归档内容放到 `files/`。跨卷时先暂存原件，完整复制后再将副本移动到目标路径。
3. `trash_list` 识别当前布局和早期 JavaScript 版的 `local-entries/<UUID>/record.json` 与 `data/` 布局。损坏记录和缺失归档的记录会被跳过，并保留磁盘上仍存在的数据。
4. `restore` 校验原路径仍在当前工作区。冲突时可改名或跳过。归档成功移回工作区后移除对应元数据。
5. `purge` 根据当前可识别的记录确定清理范围，向 DSH 请求单次审批，获批后在写锁内再次查找并清理这些 ID。

`safe_delete`、`restore` 和 `purge` 要求会话允许修改文件。条目在共享回收站中可见，`purge` 的范围也以当前回收站为准。条目保留到恢复或获批清理。

安装、配置键和工具参数见 [README](../README.md)。上游 TypeScript 版的工作区回收区、保留策略和配置见 [历史 README](../README.zh.md)。
