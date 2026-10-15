# 任务及测试

- [x] 用四色角标验证全部 8 种 EXIF 方向及父方向回退，验证嵌入方向优先、源缓冲区不变：[thumbnail-render.test.ts](../../../tests/thumbnail-render.test.ts)。覆盖规格 1、2、4、6。
- [x] RAW 工具输出解析、优先级、非法方向、失败回退、有标签时避免额外进程、原文件只读及临时目录清理：[thumbnail-raw-orientation.test.ts](../../../tests/thumbnail-raw-orientation.test.ts)。覆盖规格 2–3、6；外部 exiv2 输出受控，渲染和文件操作使用真实实现。
- [x] 已摆正大缓存生成小预览时不二次旋转：[thumbnail-service.test.ts](../../../tests/thumbnail-service.test.ts)。覆盖规格 4。
- [x] 旧渲染版本成功、失败及较大尺寸缓存失效：[thumbnail-cache.test.ts](../../../tests/thumbnail-cache.test.ts)。覆盖规格 5。
- [x] 同步现行规格、GUI 和功能索引。
- [x] 独立 Electron 配置验证竖拍 EXIF 照片及旧错误方向缓存，核对浏览和大图方向、原片只读。
- [x] 最终类型检查和全量测试。

实际 Electron 验证使用带方向 6 的 120×80 四色样本，并预置旧版横向缓存。应用首次显示即重建为 80×120，检查器像素四角顺序符合顺时针摆正；网格与大图尺寸一致，手动 90° 旋转继续叠加。原片 SHA-256、设备、inode、大小、mtime、ctime 及 EXIF 方向标签均未改变。RAW 外部工具协议通过受控输出测试覆盖，不声称已验证每一种相机 RAW 文件。
