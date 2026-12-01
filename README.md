# 文件回收站（dsh-safe-delete）

给 [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) 用的本地文件回收站：把删除变成「移入回收站」，并记录每个文件的原始路径和来源会话，随时可以按原路径恢复。

使用同一个 `trashDir` 的会话共享回收站。你可以从其他会话查找条目，并在原路径位于当前工作区时恢复。

## 为什么需要它

模型执行删除时通常直接调用 `rm` / `Remove-Item`，文件立即消失且无法恢复。本插件做三件事：

1. 用 `safe_delete` 取代直接删除，文件被移动到回收站而不是销毁；
2. 拦截常见的直接删除命令和 `apply_patch` 的删除文件操作，迫使模型走 `safe_delete`；
3. 提供 `trash_list` / `restore` / `purge`，让「删除」变成可回退、可审计的操作。

## 功能特性

- **共享回收站**：同一个 `trashDir` 下的所有会话、所有工作区共用一份记录，`trash_list` 会标注每条记录来自哪个会话。
- **按原路径恢复**：记录里保存绝对原始路径，`restore` 直接放回原位；父目录不存在会自动重建。
- **同名不覆盖**：回收站内文件名带 UUID 后缀，删除同名文件不会互相覆盖；恢复时目标已存在则自动改名为 `文件名 (1).ext`。
- **同盘与跨盘移动**：同盘直接重命名。跨盘先暂存原件，复制完成后才放到目标位置。发生错误时会尝试恢复原路径，无法恢复时会在报错里给出保留原件的位置。
- **长文件名兼容**：归档名超过 255 字节时改用 UUID，扩展名能放下时仍会保留。
- **删除守卫**：默认拦截 Bash 和 PowerShell 中直接调用的 `rm`、`rmdir`、`unlink`，以及 PowerShell 的 `Remove-Item`、`ri`、`del`、`erase`、`rd` 和 `apply_patch` 的删除文件操作。
- **永久清理需审批**：`purge` 会向 DSH 申请批准，未获批准不会执行。
- **设置页可视化**：在 DSH 设置里直接改回收站位置，保存后立即生效，无需重启。
- **原子写入**：元数据先写 `.pending` 再 rename，配合文件锁，多个会话并发删除不会串号。

## 安装

在 DSH 的 **设置 → 插件** 中打开安装入口，填写 `git+https://github.com/xiaohan2004/dsh-safe-delete.git`。也可以使用 CLI。

```sh
dsh plugin --profile web add "git+https://github.com/xiaohan2004/dsh-safe-delete.git"
```

将 `web` 换成你实际使用的 profile。仓库已包含可加载的 JavaScript 文件，可以直接安装，无需指定版本、编译或另装插件依赖。DSH 的安装列表中，包名是 `@local/dsh-safe-delete`，配置项 ID 是 `local-safe-delete`。默认回收站位于 `$DSH_HOME/local-safe-delete-trash`。

## 配置

在 DSH 设置中打开「文件回收站」修改回收站路径。也可以在安装插件的 profile 下，通过 `cordis.patch.yml` 覆盖插件配置。

```yaml
- id: local-safe-delete
  config:
    trashDir: E:\.dsh-safe-delete-trash
    blockDeleteCommands: true
```

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `trashDir` | string | `$DSH_HOME/local-safe-delete-trash` | 回收站绝对路径。留空使用默认位置。必须是绝对路径；可以位于驱动器根目录下（如 `E:\xxx-trash`）。 |
| `blockDeleteCommands` | boolean | `true` | 是否拦截常见的直接删除命令和 `apply_patch` 删除文件操作。通过 profile 配置修改。 |

`trashDir` 声明为 **volatile** 字段：保存设置时只就地刷新引用、不重新挂载插件，所以**下一次删除立即进入新位置**，不需要重启。

## 工具

### `safe_delete`

把工作区内的文件或目录移入回收站。

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `paths` | string[] | 是 | 相对当前工作目录或绝对路径。 |
| `recursive` | boolean | 否 | 删除目录时必须为 `true`。 |

```jsonc
// 调用
{ "paths": ["src/old.ts", "build"], "recursive": true }

// 返回
{
  "trashRoot": "E:\\.dsh-safe-delete-trash",
  "entries": [
    {
      "id": "97c79043-956a-42a4-b858-f1936192ad76",
      "originalPath": "E:\\proj\\src\\old.ts",
      "workspace": "E:\\proj",
      "deletedAt": "2026-11-27T07:50:48.129Z",
      "sessionId": "session-...",
      "trashPath": "E:\\.dsh-safe-delete-trash\\files\\old.97c79043-....ts"
    }
  ]
}
```

单个路径失败不会中断整批，失败项以 `{ path, error }` 返回。

### `trash_list`

列出回收站中的条目。

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `sessionId` | string | 否 | 只返回该会话删除的条目。 |

返回 `{ trashRoot, currentSessionId, entries }`，按删除时间倒序。省略 `sessionId` 时查看当前回收站中所有可识别的条目。

### `restore`

把条目恢复到原始路径。

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ids` | string[] | 是 | 要恢复的条目 ID。 |
| `onConflict` | `"rename"` \| `"skip"` | 否 | 原路径已存在时的处理方式，默认 `rename`（改名为 `文件名 (1).ext`）；`skip` 则跳过并在结果里标注 `skipped`。 |

只能恢复原路径位于当前工作区的条目。返回的每条结果包含 `id`，以及 `restoredTo`、`skipped` 或 `error`。

### `purge`

永久删除条目，**需要 DSH 审批**。

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ids` | string[] | 二选一 | 要永久清理的条目 ID。 |
| `all` | boolean | 二选一 | `true` 表示清理当前回收站中所有可识别的条目，可能来自不同会话或工作区。 |

审批被拒绝（或当前会话审批不可用）时返回「未获清理批准」，不做任何修改。

## 回收站目录结构

```text
<trashDir>/
├── files/                          # 归档内容，文件名带 UUID 防止覆盖
│   └── old.97c79043-956a-42a4-b858-f1936192ad76.ts
└── local-entries/                  # 每条一个元数据文件
    └── 97c79043-956a-42a4-b858-f1936192ad76.json
```

元数据示例：

```json
{
  "id": "97c79043-956a-42a4-b858-f1936192ad76",
  "originalPath": "E:\\proj\\src\\old.ts",
  "workspace": "E:\\proj",
  "deletedAt": "2026-11-27T07:50:48.129Z",
  "sessionId": "session-..."
}
```

同时兼容早期 JavaScript 版使用的 `local-entries/<id>/record.json` 与 `local-entries/<id>/data/`。扫描时会跳过损坏的元数据和缺失归档内容的记录，并保留仍在磁盘上的归档。回收站没有自动过期或容量清理。

`files/` 与 `local-entries/` 在第一次删除时自动创建。

## 行为与约束

**路径必须在当前工作区内。** `safe_delete` 和 `restore` 都要求路径在工作区根目录之内，并拒绝工作区根目录、回收站目录、其内部路径及其上级目录。

**回收站可以放在驱动器根目录下。** 例如 `E:\.dsh-safe-delete-trash`。`safe_delete` 会拒绝 `E:\` 这类驱动器根路径。

**删除目录必须显式 `recursive: true`**，避免误删整棵子树。

**只读模式禁止删除。** 会话的沙箱策略为 `read-only` 时，`safe_delete` / `restore` / `purge` 直接报错。

**切换回收站位置不会搬迁旧数据。** 旧条目仍留在旧目录里，`trash_list` 只看当前 `trashDir`。想找回旧条目，把 `trashDir` 改回旧路径即可，数据没有丢。

**守卫检查工具提交的命令。** 它只检查常见 shell 命令位置和补丁里的删除指令。由脚本或其他程序执行的删除仍取决于 DSH 的沙箱和审批策略。

## 设置界面

插件在 DSH 里提供两个入口，指向同一份配置：

- **插件页**：插件 → 已安装 → 文件回收站
- **设置页**：设置 → 文件回收站（排在「通用设置 / 模型 / 内置插件 / Agent 预设」之后）

页面提供「回收站位置」输入框、「保存」和「恢复默认」。表单直接复用 DSH 官方 UI 组件的样式（`@deepseek-ai/dsh-client-ui-primitives`），外观与内置设置页一致。

## 常见问题

**删了同名文件会覆盖吗？**
不会。归档名带 UUID 后缀，每条记录独立。

**回收站能跨会话使用吗？**
能。同一个 `trashDir` 下所有会话共享；`trash_list` 的每条记录都带 `sessionId`，可按会话筛选。

**`purge` 报「未获清理批准」？**
清理需要在 DSH 审批提示中选择「允许一次」。当前会话无法交互时，可以在支持审批的会话中重试。

**改了回收站位置后，之前删的文件在哪？**
在旧的回收站目录里。把位置改回去就能看到并恢复；两个目录不会自动合并。

**为什么回收站里没有刚删的文件？**
检查三件事：文件是否确实在工作区内、`trashDir` 是否被多个会话改过、以及当前会话是否为只读模式。

## 文件结构

```text
dsh-safe-delete/
├── index.js            # 插件入口：Config、删除守卫、四个工具
├── trash.js            # 回收站实现：路径校验、移动、扫描、恢复、清理
├── host.js             # 解析 DSH 运行时提供的官方模块
├── client.js           # 设置界面（插件页 + 设置页共用同一组件）
├── cordis.patch.yml    # 把插件插入 Loader 配置树
├── locale/
│   ├── zh.json         # 插件元信息（中文）
│   └── en.json         # 插件元信息（英文）
├── tests/local-plugin.test.mjs # JavaScript 版的测试
├── docs/design.md      # 当前实现的模块和数据流
├── examples/           # profile 配置与工具调用示例
└── package.json
```

插件通过 `host.js` 复用 DSH 提供的 `@deepseek-ai/*` 模块。上游 TypeScript 源码仍保存在 `src/`，其历史说明见 [README.zh.md](README.zh.md)。当前安装包的加载入口是根目录的 JavaScript 文件。

## 兼容性

- 面向 DSH 0.2 系列的 Web 界面和桌面端。已用 Windows 上的 DSH `0.2.2-rc.5` 验证 GitHub 安装。
- `trashDir` 使用了 cordis 的 volatile 配置机制，需要 DSH 支持 `volatile` 字段（0.2 及以上）。
- Windows 上路径校验按 `C:\` / `\\server\share` 规则；POSIX 上按 `/` 规则。

## 许可

本 fork 基于 [Qintsg/dsh-safe-delete](https://github.com/Qintsg/dsh-safe-delete)，沿用 [Apache-2.0 许可](LICENSE)。当前包通过本 GitHub 仓库分发。

## 本地验证

在 Node.js 22 或 24 上运行以下命令。

```sh
npm test
npm pack --dry-run --ignore-scripts
```

测试检查插件入口、中英文元数据和回收恢复行为。GitHub CI 会在 Windows 和 Ubuntu 上执行相同命令，并校验 `v*` 标签与 `package.json` 里的版本号是否一致。
