# 构建与分发

[返回文档导航](README.md) · [安装已有软件包](linux.md) · [参与开发](../CONTRIBUTING.md)

## 在 GitHub Actions 中构建

[Linux packages](../.github/workflows/linux.yml) 在 Ubuntu x86_64 构建机上生成四种包和一份 `SHA256SUMS`。普通分支提交和拉取请求不会触发打包。手动构建与专用分支验证只上传 Actions 产物。

| 目的 | 操作 |
| --- | --- |
| 验证尚未合入默认分支的工作流 | 推送到专用分支 `codex/verify-linux-packages`，在 [Actions](https://github.com/huilux/photography-file-management/actions) 查看该提交的构建结果 |
| 试用某个分支 | 工作流进入仓库默认分支后，打开 [Actions → Linux packages](https://github.com/huilux/photography-file-management/actions/workflows/linux.yml)，点击 **Run workflow**，选择目标分支 |
| 构建指定版本 | 向仓库推送与 `package.json` 版本对应的标签。例如版本 `0.1.0` 对应 `v0.1.0`。以 `v` 开头但版本不符的标签会在构建前报错 |
| 下载 | 进入成功的运行记录，下载 **Artifacts** 下的 `photography-file-management-<版本>-linux-x64-bundle`，解开外层压缩包 |

工作流按 [.nvmrc](../.nvmrc) 选择 Node.js，用 `npm ci` 安装锁定依赖，运行类型检查和单元测试，再调用 [Electron Forge 配置](../forge.config.ts) 打包。上传前会核对文件、安装 DEB，并在虚拟桌面中启动应用生成一张缩略图。

## 发布版本

1. 更新 `package.json` 与锁文件的版本，在[更新日志](../CHANGELOG.md)中添加对应的二级标题，例如 `## v0.1.0`。标题下的正文会用作发布说明，写明实际验证范围、已知限制和签名状态。
2. 确认要发布的提交，推送与版本一致的标签。只有标签推送才会在检查成功后启动独立的草稿任务。仅该任务获得写入权限，下载同一次构建的四个软件包，再次校验后连同 `SHA256SUMS` 上传到预览版草稿。
3. 打开 [GitHub Releases](https://github.com/huilux/photography-file-management/releases)，核对标签、说明和五个附件，确认预览版选项后再发布。打包本身不会对外发布，也不会替换同名草稿或已发布版本。

如果上传中断，先查看已有草稿。可用同一次 Actions 运行的产物补齐缺失文件并核对整份校验和。不要混用不同运行生成的文件，或将二进制包提交到源码仓库。

## 本地调试与复现

日常开发可按[项目首页](../README.md#从源码运行)启动应用，无需本地安装所有打包工具。若要复现自动构建，先安装 Node.js、npm 和工作流中列出的系统工具。

```bash
npm ci
npm run typecheck
npm test
npm run release:linux
bash tests/electron/check-linux-packages.sh
```

使用普通用户打包。完整流程需要 `dpkg-deb`、`fakeroot`、`rpmbuild`、`zip`、`makepkg` 和 `zstd`。检查时还需 `rpm`、`bsdtar` 和 `desktop-file-validate`。只调试一种格式时可单独运行下表中的命令。

| 目标 | 命令 | 输出位置 |
| --- | --- | --- |
| 解包应用 | `npm run package` | `out/摄影素材管理-linux-x64/` |
| DEB | `npm run make -- --targets deb` | `out/make/deb/x64/` |
| RPM | `npm run make -- --targets rpm` | `out/make/rpm/x64/` |
| ZIP | `npm run make -- --targets zip` | `out/make/zip/linux/x64/` |
| DEB、RPM、Arch、ZIP 和校验和 | `npm run release:linux` | `out/release/<版本>/` |

[汇总脚本](../packaging/collect-linux.sh)用本轮的 DEB 作为 [Arch 配方](../packaging/arch/PKGBUILD)的输入。它只解出应用文件，不执行安装脚本。构建机跳过 Arch 运行库检查，目标机器安装时仍由 pacman 解析包中声明的依赖。[RPM 宏](../packaging/rpm/macros)使新版 rpmbuild 能找到 Forge 暂存的文件，并保留预编译的 Electron 和 sharp 二进制文件。

## 验证范围

[包检查脚本](../tests/electron/check-linux-packages.sh)会验证校验和、架构、桌面入口、图标、许可证和应用归档的一致性。[原生启动检查](../tests/electron/check-package.py)使用隔离的用户配置，验证 Electron 和 sharp 能读取样片并生成缩略图。

在一个系统解包运行不能证明其他发行版的安装、升级、菜单集成、回收站及媒体解码都正常。发布说明应区分包内容检查、启动检查和目标发行版实测。更完整的界面与文件操作检查见[测试与验收依据](testing.md)。
