<div align="center">
  <img src="assets/icon.svg" width="88" height="88" alt="">
  <h1>摄影素材管理</h1>
  <p>在 Linux 上直接浏览、挑选和整理文件夹里的照片、RAW 与视频。</p>
  <p>
    <a href="https://github.com/huilux/photography-file-management/actions/workflows/linux.yml"><img alt="Linux 构建状态" src="https://github.com/huilux/photography-file-management/actions/workflows/linux.yml/badge.svg?event=push"></a>
    <a href="https://github.com/huilux/photography-file-management/releases"><img alt="最新版本（含预览版）" src="https://img.shields.io/github/v/release/huilux/photography-file-management?include_prereleases&amp;label=version"></a>
    <a href="https://github.com/huilux/photography-file-management/releases"><img alt="发行版累计下载次数" src="https://img.shields.io/github/downloads/huilux/photography-file-management/total"></a>
  </p>
  <p>
    <a href="https://github.com/huilux/photography-file-management/releases">下载发行版</a> ·
    <a href="docs/linux.md">安装指南</a> ·
    <a href="docs/user-guide.md">使用指南</a> ·
    <a href="CHANGELOG.md">更新日志</a> ·
    <a href="https://github.com/huilux/photography-file-management/issues/new/choose">反馈问题</a> ·
    <a href="CONTRIBUTING.md">参与开发</a>
  </p>
</div>

![素材浏览的单图模式。在左侧切换文件夹，底部胶片条连续选片，右侧查看快门、光圈、焦距和 ISO](assets/screenshots/photo.webp)

拍完一张卡，想先看照片，再决定哪些要复制？打开已挂载的存储卡，挑选要保留的文件，核对目标路径后再复制。已经存放在电脑里的素材可以直接打开，无需先导入图库。

## 下载安装

目前提供 **Linux x86_64 预览版**。从 [GitHub Releases](https://github.com/huilux/photography-file-management/releases) 选择一个对应的包，下载同一版本的 `SHA256SUMS`。[安装指南](docs/linux.md)包含校验、安装和卸载命令。也可[从源码运行](#从源码运行)。

| 系统 | 选择的文件 |
| --- | --- |
| Debian、Ubuntu、Linux Mint | `_amd64.deb` |
| Fedora 等使用 DNF 的发行版 | `.x86_64.rpm` |
| Arch Linux、Manjaro | `-x86_64.pkg.tar.zst` |
| 其他使用 glibc 的 Linux 桌面 | `-linux-x64.zip`，解压后直接运行 |

首次打开默认进入「目录对账」。想先看照片，按 **Alt+2** 进入「素材浏览」，选中一个文件夹，点击「从这里开始浏览」。标准键位下按 `E` 看单图，`G` 回到网格，`F9` 收起侧栏，`F1` 查看快捷键。

## 看看实际界面

| 从存储卡挑选 | 比较候选照片 | 核对交付目录 |
| --- | --- | --- |
| [![浅色主题下的导入图库，已勾选 17 张照片并开启 SHA-256 校验](assets/screenshots/import.webp)](assets/screenshots/import.webp) | [![四张照片同步对比，每张照片下方显示拍摄参数](assets/screenshots/comparison.webp)](assets/screenshots/comparison.webp) | [![对账结果分别显示已配对和仅存在于一侧的文件](assets/screenshots/reconcile.webp)](assets/screenshots/reconcile.webp) |
| [素材导入](docs/user-guide.md#素材导入)保留相对路径和修改时间，可选 SHA-256 完整校验。 | [多张照片对比](docs/user-guide.md#多张照片对比)支持跨目录选 2～4 张，同步缩放和平移。 | [目录对账](docs/user-guide.md#目录对账)按文件名主体配对，列出缺少的文件和命名冲突。 |

点击缩略图查看大图。界面来自实际运行的应用，风景样片由 AI 生成，拍摄参数和目录均为演示数据。

## 按任务选择工具

- **核对 JPG 和 RAW**。例如 `DSC_4101.JPG` 与 `DSC_4101.NEF` 会按 `DSC_4101` 配对。目录对账只看两侧第一层，配对成功不能证明文件内容相同。
- **整理一批素材**。在[导入归类](docs/user-guide.md#导入归类)里按后缀或用途分目录，预览移动计划，核对 XMP 等附属文件。可撤销最近一次成功归类。
- **找占空间的副本**。[重复文件扫描](docs/user-guide.md#重复文件扫描)递归查找内容相同的文件。两张构图相近的连拍照片不会仅凭画面相似被判为重复。
- **检查延时序列**。[延时素材体检](docs/user-guide.md#延时素材体检)提示待核对的拍摄间隔和参数变化，保留原始文件名。
- **检查媒体环境**。在[设置](docs/user-guide.md#设置与异常恢复)里检查 Exiv2、FFmpeg 和 FFprobe，管理缓存或导出任务报告。RAW 预览取自内嵌图，应用不做 RAW 显影。

## 操作前须知

**导入只读来源，归类会移动本地文件。** 两者执行前都会检查计划，遇到目标冲突不会覆盖。中途停止导入会保留已完成的副本，停止归类会尝试回滚。请保留独立备份。

浏览和查重清理只移入回收站。目录对账还可选择**永久删除**。确认前请核对完整路径、附属文件和筛选外的勾选项。发生中断时按[恢复指引](docs/user-guide.md#设置与异常恢复)操作。

## 从源码运行

需要 Linux 图形桌面、Git、npm 和 [.nvmrc](.nvmrc) 指定的 Node.js 版本。以下命令使用 nvm。

```bash
git clone https://github.com/huilux/photography-file-management.git
cd photography-file-management
nvm install
npm ci
npm start
```

## 文档与贡献

[文档导航](docs/README.md) · [贡献指南](CONTRIBUTING.md) · [自动构建](docs/build.md) · [报告安全问题](SECURITY.md) · [MIT 许可证](LICENSE)
