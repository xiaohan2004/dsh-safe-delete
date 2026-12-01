# 文件回收站示例

先按 [README](../README.md) 安装插件。[cordis.yml](cordis.yml) 是 profile 的配置覆盖示例。若要自定义，将示例条目加入该 profile 的 `cordis.patch.yml`，并把 `trashDir` 改成你需要的绝对路径。

## 工具调用

| 用途 | 调用 |
| --- | --- |
| 回收文件 | `safe_delete({ "paths": ["notes/draft.md"] })` |
| 回收目录 | `safe_delete({ "paths": ["dist"], "recursive": true })` |
| 查看当前回收站 | `trash_list({})` |
| 恢复条目，遇到同名文件时跳过 | `restore({ "ids": ["97c79043-956a-42a4-b858-f1936192ad76"], "onConflict": "skip" })` |
| 清理条目，经 DSH 审批后永久删除 | `purge({ "ids": ["97c79043-956a-42a4-b858-f1936192ad76"] })` |

恢复或清理前，先用 `trash_list` 获取实际的条目 ID。
