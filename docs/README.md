# 文档导航

[项目首页与界面截图](../README.md) · [更新日志](../CHANGELOG.md) · [发行版下载](https://github.com/huilux/photography-file-management/releases)

## 安装与使用

| 我想做什么 | 从哪里开始 |
| --- | --- |
| 选择发行版、验证下载或升级 | [Linux 安装指南](linux.md) |
| 第一次打开应用 | [选择工作区](user-guide.md#选择工作区) · [目录导航](user-guide.md#目录导航) · [标准与 Vim 键位](user-guide.md#键位方式) |
| 从卡上导入并整理照片 | [素材导入](user-guide.md#素材导入) · [导入归类](user-guide.md#导入归类) · [附属文件与撤销](user-guide.md#附属文件与撤销) |
| 看图、选片或检查延时序列 | [素材浏览](user-guide.md#素材浏览) · [多张照片对比](user-guide.md#多张照片对比) · [延时素材体检](user-guide.md#延时素材体检) |
| 核对两个目录或清理副本 | [目录对账](user-guide.md#目录对账) · [重复文件扫描](user-guide.md#重复文件扫描) · [多选素材与批量清理](user-guide.md#多选素材与批量清理) |
| 处理异常、查看任务报告 | [设置与异常恢复](user-guide.md#设置与异常恢复) |
| 查阅术语 | [素材来源、拍摄批次目录、归类计划与附属文件](glossary.md) |

## 贡献与维护

- [贡献指南](../CONTRIBUTING.md)涵盖开发环境、验证和提交要求。涉及文件丢失、越权或覆盖的风险请先阅读[安全报告](../SECURITY.md)。
- [构建与分发](build.md)介绍 GitHub Actions、各发行版的软件包及本地复现方式。
- [功能规格](functional-specification.md)描述当前行为与文件安全契约。[文件操作与恢复设计](file-operations.md)详述授权、复制发布、移动、回滚和恢复。
- [架构说明](architecture.md)介绍进程职责、信任边界、预览调度和本地存储。[架构决策](adr/README.md)记录取舍及已被取代的约束。
- [测试与验收依据](testing.md)将功能映射到回归用例。[原生 Electron 检查](../tests/electron/README.md)提供隔离窗口、合成素材和打包成品的验证方法。
