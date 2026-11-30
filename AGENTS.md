# AGENTS.md

本项目为 **DeepSeek Harness（DSH）安全删除插件** 的源码仓库。

## 项目概览

- **名称**：dsh-safe-delete
- **类型**：DSH 插件（Cordis/Node.js 生态）
- **技术栈**：原生 JavaScript（ESM）和 Node.js 内置测试工具。
- **插件入口**：仓库根目录的 `index.js` 和 `client.js`，直接由 DSH 加载。

## 常用命令

```bash
npm test
npm pack --dry-run --ignore-scripts
```

## 语言要求

- 默认使用简体中文进行对话，代码注释使用简体中文。
- 当前版本的说明见 `README.md`。`README.zh.md` 记录上游 TypeScript 实现。

## 编码规范

- 除特殊说明外，使用 UTF-8 编码、LF 换行（参见 `.editorconfig`）。
- 所有代码文件需要有文件头注释；函数使用 reStructuredText 风格注释和类型标注。
- 单文件超过 500 行时默认需要拆分解耦；拆分后文件过多时使用文件夹整合。
- 当前插件的行为变更应在 `tests/local-plugin.test.mjs` 中覆盖。

## 目录结构

```
index.js                     # Host 入口、工具与删除守卫
host.js                      # 解析 DSH 宿主提供的模块
trash.js                     # 回收、列表、恢复和清理
client.js                    # 设置界面
cordis.patch.yml             # DSH bundle 配置
locale/                      # 中英文插件元数据
tests/local-plugin.test.mjs  # 当前 JavaScript 插件的验证
.github/workflows/ci.yml     # Windows 和 Ubuntu 上的 Node 22/24 验证
```

## 架构约定

- Host 通过 `host.js` 复用 DSH 提供的 `@deepseek-ai/*` 模块。
- Host 半区提供 Service / Tool / 设置路由；Client 半区经 Slot 注册设置卡片，
  文案跟随 DSH 语言。
- 所有 Service、Tool、事件监听、定时器、路由必须注册到当前 Fiber，可逆释放。

## 官方文档（重点参考）

- 插件开发入门：https://deepseek-harness.github.io/deepseek-harness/develop/basic/
- 工具定义 DSL：https://deepseek-harness.github.io/deepseek-harness/develop/basic/tool
- 插件配置：https://deepseek-harness.github.io/deepseek-harness/develop/basic/config
- 官方源码（实现细节以源码为准）：https://github.com/deepseek-ai/deepseek-harness
