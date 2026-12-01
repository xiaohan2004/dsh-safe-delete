# 参与贡献（Contributing）

欢迎对本项目贡献代码、文档或反馈问题！请先阅读本指南。

## 行为准则

参与本项目即表示同意遵守 [行为准则](./CODE_OF_CONDUCT.md)。

## 开发环境

使用 Node.js 22 或 24。DSH 直接加载根目录的 JavaScript 文件，测试使用 Node.js 内置测试工具，无需安装依赖。

## 常用命令

| 命令             | 说明                         |
| ---------------- | ---------------------------- |
| `npm test` | 运行 `tests/local-plugin.test.mjs` 中的测试 |
| `npm pack --dry-run --ignore-scripts` | 预览安装包，核对入口、补丁和语言包 |

## 编码规范

- 默认使用简体中文进行交流，代码注释使用简体中文。
- 遵循 `.editorconfig`（UTF-8、LF 换行、2 空格缩进）。
- 所有代码文件需包含文件头注释；函数使用 reStructuredText 风格注释与类型标注。
- 单文件超过 500 行时需拆分解耦；拆分后文件过多时使用文件夹与路由整合。
- 涉及插件行为或打包的改动，提交前运行上面的两条命令。模块职责见 [设计说明](docs/design.md)。

## 提交流程

1. Fork 本仓库并创建特性分支：`feat/xxx` 或 `fix/xxx`。
2. 编写代码与对应单元测试（新功能必须有测试覆盖）。
3. 提交信息遵循 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/) 规范。
4. 发起 Pull Request，填写 [PR 模板](./.github/PULL_REQUEST_TEMPLATE.md)。

## Issue 报告

请使用 [Bug 报告模板](./.github/ISSUE_TEMPLATE/bug_report.yml) 与
[功能建议模板](./.github/ISSUE_TEMPLATE/feature_request.yml) 提交 Issue。
