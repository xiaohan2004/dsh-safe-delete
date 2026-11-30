# 文件回收站（dsh-safe-delete）

给 [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) 用的本地文件回收站：把删除变成「移入回收站」，并记录每个文件的原始路径和来源会话，随时可以按原路径恢复。

DSH 会话之间共享同一个回收站，所以一个会话误删的文件，在另一个会话里也能找回来。

## 为什么需要它

模型执行删除时通常直接调用 `rm` / `Remove-Item`，文件立即消失且无法恢复。本插件做三件事：

1. 用 `safe_delete` 取代直接删除，文件被移动到回收站而不是销毁；
2. 拦截常见的直接删除命令和 `apply_patch` 的删除文件操作，迫使模型走 `safe_delete`；
3. 提供 `trash_list` / `restore` / `purge`，让「删除」变成可回退、可审计的操作。

## 功能特性

- **共享回收站**：同一个 `trashDir` 下的所有会话、所有工作区共用一份记录，`trash_list` 会标注每条记录来自哪个会话。
- **按原路径恢复**：记录里保存绝对原始路径，`restore` 直接放回原位；父目录不存在会自动重建。
- **同名不覆盖**：回收站内文件名带 UUID 后缀，删除同名文件不会互相覆盖；恢复时目标已存在则自动改名为 `文件名 (1).ext`。
- **跨卷安全移动**：同盘 rename 一步完成；跨盘时先隔离原件、复制完成后再发布，失败会回滚，绝不留半截文件。
- **长文件名兼容**：源文件名接近 255 字节上限时，自动改用 UUID 作为归档名。
- **删除守卫**：默认拦截 `rm`、`rmdir`、`unlink`、`Remove-Item`、`del`、`erase`、`rd`，以及 `apply_patch` 里的 `*** Delete File:`。
- **永久清理需审批**：`purge` 会向 DSH 申请批准，未获批准不会执行。
- **设置页可视化**：在 DSH 设置里直接改回收站位置，保存后立即生效，无需重启。
- **原子写入**：元数据先写 `.pending` 再 rename，配合文件锁，多个会话并发删除不会串号。

## 安装

这是一个本地插件，通过 profile 的 bundles 挂载。

```sh
# 1. 把插件目录放到 profile 的 plugins 下（示例为 share profile）
#    <DSH_HOME>/profiles/share/plugins/local-safe-delete/

# 2. 在 profile 的 package.json 里登记依赖与 bundle
#    "dependencies": { "@local/dsh-safe-delete": "link:plugins/local-safe-delete" }
#    "dsh": { "profile": { "bundles": [ ..., "@local/dsh-safe-delete" ] } }

# 3. 重启 DSH
```

插件自身的 `cordis.patch.yml` 会把它插入 Loader 配置树：

```yaml
- insert:
    - id: local-safe-delete
      name: '@local/dsh-safe-delete'
```

安装后无需额外配置即可使用，默认回收站位于 `$DSH_HOME/local-safe-delete-trash`。

## 配置

在 DSH 设置中打开「文件回收站」，或直接编辑 profile 的 `cordis.patch.yml`：

```yaml
- id: local-safe-delete
  name: "@local/dsh-safe-delete"
  config:
    trashDir: E:\.dsh-safe-delete-trash
    blockDeleteCommands: true
```

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `trashDir` | string | `$DSH_HOME/local-safe-delete-trash` | 回收站绝对路径。留空使用默认位置。必须是绝对路径；可以位于驱动器根目录下（如 `E:\xxx-trash`）。 |
| `blockDeleteCommands` | boolean | `true` | 是否拦截直接删除命令和 `apply_patch` 删除文件操作。设为 `false` 可关闭守卫（不推荐）。 |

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

返回 `{ trashRoot, currentSessionId, entries }`，按删除时间倒序。

### `restore`

把条目恢复到原始路径。

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ids` | string[] | 是 | 要恢复的条目 ID。 |
| `onConflict` | `"rename"` \| `"skip"` | 否 | 原路径已存在时的处理方式，默认 `rename`（改名为 `文件名 (1).ext`）；`skip` 则跳过并在结果里标注 `skipped`。 |

### `purge`

永久删除条目，**需要 DSH 审批**。

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `ids` | string[] | 二选一 | 要永久清理的条目 ID。 |
| `all` | boolean | 二选一 | `true` 表示清空当前回收站的全部条目（可能来自不同会话）。 |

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

同时兼容 1.0 早期的旧布局（`local-entries/<id>/record.json` + `local-entries/<id>/data/`）：读取时会识别，恢复/清理后自动回收空目录。

`files/` 与 `local-entries/` 在第一次删除时自动创建。

## 行为与约束

**路径必须在当前工作区内。** `safe_delete` 和 `restore` 都会校验：路径必须位于会话的工作区根目录之内，且不能是回收站本身或位于回收站内。这样回收站不会被自己吞掉，也无法跨工作区误删。

**不能操作驱动器根目录。** 主动拒绝删除 `E:\` 这类根路径。但回收站目录本身**可以**放在驱动器根下（如 `E:\.dsh-safe-delete-trash`）—— 这一点曾因 Windows 上 `mkdir('E:\')` 报 EPERM 而出过问题，现已修复并纳入回归测试。

**删除目录必须显式 `recursive: true`**，避免误删整棵子树。

**只读模式禁止删除。** 会话的沙箱策略为 `read-only` 时，`safe_delete` / `restore` / `purge` 直接报错。

**切换回收站位置不会搬迁旧数据。** 旧条目仍留在旧目录里，`trash_list` 只看当前 `trashDir`。想找回旧条目，把 `trashDir` 改回旧路径即可，数据没有丢。

**守卫覆盖的范围有限。** 它识别的是「命令位置上的删除命令」，不是完整 shell 解析。脚本内部、程序里的删除（例如 `node -e "fs.rm(...)"`）不会被拦截 —— 这是有意的取舍，守卫用来约束直白的删除调用，而不是构建沙箱。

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
说明审批没有通过。如果当前会话关闭了审批交互（例如自动化运行），审批会被自动拒绝，此时请改用 `restore` 或手动清理目录。

**改了回收站位置后，之前删的文件在哪？**
在旧的回收站目录里。把位置改回去就能看到并恢复；两个目录不会自动合并。

**为什么回收站里没有刚删的文件？**
检查三件事：文件是否确实在工作区内、`trashDir` 是否被多个会话改过、以及当前会话是否为只读模式。

## 文件结构

```text
local-safe-delete/
├── index.js            # 插件入口：Config、删除守卫、四个工具
├── trash.js            # 回收站实现：路径校验、移动、扫描、恢复、清理
├── host.js             # 从 DSH 运行时（app.asar）解析官方模块
├── client.js           # 设置界面（插件页 + 设置页共用同一组件）
├── cordis.patch.yml    # 把插件插入 Loader 配置树
├── locale/
│   ├── zh.json         # 插件元信息（中文）
│   └── en.json         # 插件元信息（英文）
├── README.md
└── package.json
```

`host.js` 的作用：插件的 `@deepseek-ai/*` 依赖来自 DSH 自身的 `app.asar`，插件不额外打包这些模块，而是复用 DSH 运行时里已加载的同一份实例，避免出现两份 Cordis 或两份 schema 实现。

## 兼容性

- 面向 DSH 0.2 系列（Web / 桌面端）。
- `trashDir` 使用了 cordis 的 volatile 配置机制，需要 DSH 支持 `volatile` 字段（0.2 及以上）。
- Windows 上路径校验按 `C:\` / `\\server\share` 规则；POSIX 上按 `/` 规则。

## 许可

私有本地插件，未发布到 npm。

## 本地验证

在 Node.js 22 或 24 上运行以下命令。

```sh
npm test
npm pack --dry-run --ignore-scripts
```

测试检查插件入口、中英文元数据和回收恢复行为。GitHub CI 会在 Windows 和 Ubuntu 上执行相同命令，并校验 `v*` 标签与 `package.json` 里的版本号是否一致。
