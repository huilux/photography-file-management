# 任务及测试

- [x] 明确重试绕过失败缓存、合并同时重试并在普通请求后串行生成：[thumbnail-service.test.ts](../../../tests/thumbnail-service.test.ts)，覆盖规格 2–3。
- [x] 错误原因、禁用状态、缓存图片解码失败、普通卡片无嵌套按钮、过期响应丢弃：[thumbnail-component.test.tsx](../../../tests/thumbnail-component.test.tsx)，覆盖规格 1、3–5。
- [x] 检查器重试保留选择，不误触打开大图：[browser-navigation.test.tsx](../../../tests/browser-navigation.test.tsx)，覆盖规格 5。
- [x] 布尔标记与路径校验、原请求形式兼容：[thumbnail-ipc.test.ts](../../../tests/thumbnail-ipc.test.ts)，覆盖规格 6。
- [x] 同步功能索引、V1 规格和 GUI 文档。
- [x] 独立 Electron 配置验证失败缓存及缓存图片损坏后的重试，核对源文件只读和预览视图保留。
- [x] 最终类型检查和全量测试。

实际 Electron 验证使用正常临时原图及带完整文件身份的有效失败缓存；大图重新生成成功并保留 90° 旋转，失败提示正向显示，按钮不触发画布拖动。浏览检查器重试保留选择且不打开大图。只损坏临时缓存 JPEG 后重新载入应用，显示缓存解码失败提示，明确重试恢复可解码图片。原图 SHA-256、设备、inode、大小、mtime 和 ctime 全部一致，对应尺寸失败记录已清除。
