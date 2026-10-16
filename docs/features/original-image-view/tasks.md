# 任务与验证

- [x] 提取只读流并增加原图协议：[原图服务测试](../../../tests/original-image.test.ts)、[IPC 测试](../../../tests/original-image-ipc.test.ts)。验证原字节、范围、身份、软链接、迟到请求、撤销和数量上限。
- [x] 实际尺寸切换、释放与错误恢复：[原图界面测试](../../../tests/original-image-preview.test.tsx)。覆盖 6000px 原图尺寸、RAW 标签、切回适应、重试和文件变化。
- [x] 保留视频流回归：[视频服务测试](../../../tests/video-playback.test.ts)、[视频 IPC 测试](../../../tests/video-playback-ipc.test.ts)。
- [x] 类型检查、全量测试（70 文件 / 609 项）通过；真实 Electron 确认 3200×1800 原图与 EXIF 方向 6 的 1200×3000 显示，检查截图及测试源哈希、mtime、ctime、inode、mode 未变。
