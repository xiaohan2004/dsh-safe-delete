# 文件回收站发布指南

当前 JavaScript 插件通过 GitHub 仓库安装。GitHub 源码已包含 DSH 加载所需的文件，`package.json` 将 npm 包标记为 `private`。

1. 更新 `package.json` 中的版本号与 `CHANGELOG.md`，执行 `npm test` 和 `npm pack --dry-run --ignore-scripts`。
2. 将代码推到 fork 的 `main`，确认 GitHub CI 通过。
3. 为计划发布的提交打附注标签。标签的命名为 `v` 加上 `package.json` 的版本号，CI 会校验两者一致。
4. 标签通过 CI 后，可以在 GitHub 上基于该标签创建 Release，记录该版本的改动。

日常安装命令见 [README](../README.md)。命令使用仓库地址，随默认分支取得源码。若要复现某个发布版本，可以在地址末尾附加对应的标签，例如 `#v1.0.0`。
