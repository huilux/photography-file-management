# 更新日志

## v0.1.0

摄影素材管理的首个 Linux x86_64 预览版。直接打开本地文件夹看图、挑选和整理素材，无需建立图库。

### 主要功能

- 从已挂载的存储卡挑选照片和视频，保留相对路径与修改时间，可开启 SHA-256 完整校验。
- 用网格、单图和胶片条选片，查看拍摄参数，跨目录同步对比 2～4 张照片。RAW 使用内嵌预览。
- 按文件名主体核对 JPG 和 RAW，按文件内容查找重复副本，检查延时序列的拍摄间隔和参数变化。
- 按后缀或用途归类，执行前预览移动计划和附属文件去向，支持回滚及最近一次归类撤销。

### 选择安装包

| 桌面系统 | 下载文件后缀 |
| --- | --- |
| Debian、Ubuntu、Linux Mint | `_amd64.deb` |
| Fedora 等使用 DNF 的发行版 | `.x86_64.rpm` |
| Arch Linux、Manjaro | `.pkg.tar.zst` |
| 其他兼容 glibc 的 Linux 桌面 | `.zip` |

下载对应的包和 `SHA256SUMS`，在同一目录运行 `sha256sum --check --ignore-missing SHA256SUMS`。安装包未签名。自动化在 Ubuntu 24.04 上安装并启动 DEB，其他格式已核对包内容，尚未逐一验证目标发行版的安装与升级。

### 使用前请留意

首次启动按 `Alt+2` 进入素材浏览，按 `F1` 查看快捷键。建议安装 Exiv2 与 FFmpeg，随后在「设置 → 环境诊断」检查媒体支持。

导入只读来源，归类会移动电脑上的文件。浏览和查重清理只能移入回收站，目录对账可选永久删除。请先用有备份的素材试用，确认操作范围后再执行。

[安装指南](https://github.com/huilux/photography-file-management/blob/v0.1.0/docs/linux.md) · [使用指南](https://github.com/huilux/photography-file-management/blob/v0.1.0/docs/user-guide.md) · [反馈问题](https://github.com/huilux/photography-file-management/issues/new/choose)
