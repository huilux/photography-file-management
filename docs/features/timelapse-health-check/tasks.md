# 任务与验证

- [x] 编号、配对、时间、曝光参数分析：[分析测试](../../../tests/timelapse-analysis.test.ts)。包含 P100/P101 数字前缀回绕和 frame_ 连续编号边界。
- [x] 实时只读扫描、分块哈希、元数据失败/文件变化、并发与取消、大报告上限：[服务测试](../../../tests/timelapse-audit.test.ts)。
- [x] 当前窗口与框架授权、范围边界、进度归属：[IPC 测试](../../../tests/timelapse-audit-ipc.test.ts)。
- [x] 子进程取消信号及元数据观察：[元数据观察测试](../../../tests/metadata-file-observation.test.ts)。
- [x] 文件夹顺序、参数失效、进度、停止失败恢复、迟到结果、分页和嵌套预览：[体检界面测试](../../../tests/timelapse-audit-dialog.test.tsx)。
- [x] 类型检查与全量测试通过（75 文件 / 663 项），Linux x64 打包通过。Forge 生产构建验证真实 EXIF 五图：正常回绕、缺一帧、6 秒间隔、快门/ISO 变化及两文件内容候选；验证停止后重试、嵌套原图预览及焦点返回。六个查看样本与五个延时样本的 SHA-256、mtime、ctime、inode、mode 均未变化。
- [x] 弹窗阻止后台目录/工作区快捷键：[导航测试](../../../tests/app-navigation.test.tsx)、[照片对比测试](../../../tests/photo-comparison.test.tsx)。快速重复开始请求不能遗留后台任务，取消显示正常状态。

## 后续精度修正

- [x] 先复现秒级 EXIF 跨秒误报、JPEG 覆盖 RAW 子秒及冲突配对参与间隔的三项失败，再修正：[分析回归测试](../../../tests/timelapse-analysis.test.ts)。保留明显长间隔及精确子秒异常的检测。
- [x] 精度修正通过类型检查和全量 75 文件 / 668 项测试。

## 报告关联照片操作

- [x] 问题预览只浏览当前相关素材，问题对比直接打开具体照片；大候选组明确限制前四张，重复路径不重复选择。关闭子视图保留报告并恢复焦点：[报告操作回归](../../../tests/timelapse-audit-dialog.test.tsx)。
- [x] 类型检查、75 文件 / 675 项全量测试与 Linux x64 打包通过。生产构建的三图报告只预览两张问题照片，直接打开两张同名原图并显示不同来源目录；Esc 返回保留 interval 筛选与打开按钮焦点。实际截图来源辨识通过，14 个验证素材的 SHA-256、mtime、ctime、inode、mode 均未变化。

## 同帧曝光参数修正

- [x] 复现并修正 JPEG 缺失字段漏检、同帧参数冲突被忽略、等值快门/光圈/ISO 误报；失败元数据、时间矛盾与重复格式不补齐曝光字段：[曝光回归](../../../tests/timelapse-analysis.test.ts)。
- [x] 类型检查与全量 75 文件 / 681 项测试通过。
