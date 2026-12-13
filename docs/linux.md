# 在 Linux 上安装

[项目首页](../README.md) · [使用指南](user-guide.md) · [从源码构建](build.md)

## 选择安装包

在图形桌面中打开终端，运行 `uname -m`。本页的安装包适用于输出为 `x86_64` 的电脑。当前没有提供 ARM、Windows 或 macOS 安装包。

从 [GitHub Releases](https://github.com/huilux/photography-file-management/releases) 的同一版本下载一个包和 `SHA256SUMS`。如果下载的是 Actions 里的整套构建产物，先解开外层压缩包。GitHub 自动生成的 **Source code** 只包含源码。

| 你的桌面系统 | 软件包 | 安装后如何启动 |
| --- | --- | --- |
| Debian、Ubuntu、Linux Mint | DEB | 在应用菜单里搜索「摄影素材管理」 |
| Fedora 等使用 DNF 的发行版 | RPM | 在应用菜单里搜索「摄影素材管理」 |
| Arch Linux、Manjaro | pkg.tar.zst | 在应用菜单里搜索「摄影素材管理」 |
| 其他使用 glibc 的 Linux 桌面 | ZIP | 从解压目录启动 |

安装包包含 Electron，无需另外安装 Node.js。桌面系统仍需提供 GTK 3、NSS、图形和声音等运行库。优先用本机软件包管理器安装，以便一并解析依赖。

## 核对下载

进入存放文件的文件夹运行下面的命令。只下载了一种格式时，命令会跳过其他格式。

```bash
sha256sum --check --ignore-missing SHA256SUMS
```

确认准备安装的**那个文件**显示 `OK` 或“成功”。没有匹配项或校验失败时，核对版本、文件名和下载来源，重新下载后再试。校验和可以发现下载损坏，不能替代发布者签名。

## 安装与启动

以下以 `0.1.0` 为例，其他版本请替换为实际文件名。只执行适合自己系统的一组命令。

### Debian、Ubuntu 和 Linux Mint

```bash
sudo apt install ./photography-file-management_0.1.0_amd64.deb
```

### Fedora

```bash
sudo dnf install ./photography-file-management-0.1.0-1.x86_64.rpm
```

### Arch Linux 和 Manjaro

```bash
sudo pacman -U ./photography-file-management-0.1.0-1-x86_64.pkg.tar.zst
```

以上三种安装方式都可以用普通用户运行 `photography-file-management`。如果系统要求签名或报告依赖冲突，保留系统的校验设置，先核对软件来源和发行版兼容性。

### ZIP 便携版

```bash
unzip photography-file-management-0.1.0-linux-x64.zip
./摄影素材管理-linux-x64/photography-file-management
```

保留整个解压目录，主程序会从旁边的 `resources` 和其他文件加载资源。ZIP 不会注册应用菜单，仍会在当前用户的配置目录保存设置、缓存和恢复记录。如果系统不允许便携版启动 Chromium 沙箱，优先使用适合本机的安装包。

## 检查媒体支持

按 `Alt+6` 打开「设置」，选择「环境诊断」。可按需从发行版的软件仓库安装以下工具。程序检查固定路径，装在其他位置的工具可能无法被识别。

| 程序 | 用途 |
| --- | --- |
| `/usr/bin/exiv2` | 提取 RAW 内嵌预览，读取拍摄时间、相机及曝光信息 |
| `/usr/bin/ffmpeg` | 生成视频海报 |
| `/usr/bin/ffprobe` | 读取视频时长、分辨率等信息 |
| `/usr/bin/gio` | 通过“选择应用”启动外部程序，由桌面环境提供，未列入媒体诊断 |

缺少媒体工具时，部分预览和参数会缺失，仍可按文件名进行目录对账。视频能否播放还取决于当前解码器。存储卡需挂载为普通文件夹，不能直接读取相机的 MTP 或 PTP 设备路径。

第一次使用可从[素材浏览](user-guide.md#素材浏览)开始。尝试复制、移动或清理前，请用样片或有备份的素材熟悉流程。

## 更新与卸载

先完成正在进行的任务。如果启动时显示待恢复记录，按[异常恢复说明](user-guide.md#设置与异常恢复)处理。退出应用后，使用同一种安装方式升级，ZIP 请解压到新目录。

| 安装方式 | 卸载方法 |
| --- | --- |
| DEB | `sudo apt remove photography-file-management` |
| RPM | `sudo dnf remove photography-file-management` |
| Arch | `sudo pacman -R photography-file-management` |
| ZIP | 退出后移除解压的应用目录 |

卸载应用与清理用户数据是两件事。释放预览缓存可用「设置 → 预览缓存」。不要删除整个用户数据目录来跳过恢复。
