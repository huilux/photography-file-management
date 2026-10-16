# 任务及测试

- [x] 临时地址、真实只读文件流、HEAD/Range、无效请求拒绝、变化检测、撤销/重载及数量上限：[video-playback.test.ts](../../../tests/video-playback.test.ts)，覆盖规格 5–6。
- [x] 当前主框架全屏权限，其他设备/捕获权限仍拒绝：[viewer-permissions.test.ts](../../../tests/viewer-permissions.test.ts)，覆盖规格 2、5。
- [x] 窄化请求及当前主框架校验：[video-playback-ipc.test.ts](../../../tests/video-playback-ipc.test.ts)，覆盖规格 5。
- [x] 点击后播放、等待禁用、失败重试、迟到地址释放、切换停止、控件键盘边界、全屏 Esc 和对比互斥播放：[video-preview.test.tsx](../../../tests/video-preview.test.tsx)，覆盖规格 1–4。
- [x] 素材导入快速预览的导航、焦点隔离/恢复、独立选择，图片旋转及元数据入口：[import-workspace.test.tsx](../../../tests/import-workspace.test.tsx)。浏览/重复适配器继续复用 [media-preview.test.tsx](../../../tests/media-preview.test.tsx)。
- [x] 实际 Electron 播放与只读验证。
- [x] 类型检查及全量测试通过，现行文档同步。


隔离 Electron 验证使用实际主进程、预加载、渲染器和只读协议，以及临时 H.264/AAC MP4（8 秒、640×360）和损坏 MP4。未点击时保持海报；点击后实际解码并播放，原生控件可播放/暂停、跳转进度、进入全屏，Esc 退出全屏仍保留素材预览。连续 20 次真实 Tab 遍历包含原生控制栏并始终留在预览内。切换到损坏视频后，旧元素暂停且 src 被移除；损坏文件显示解码失败、重试及系统应用入口，焦点落到重试按钮。

深色主题的实际 DOM 与浅色 1080×720 视口均无页面横向溢出，浅色错误提示完全位于视口内且使用主题颜色。视频状态通过真实播放器属性和控件读取验证；视频窗口截图调用未能完成，未把截图当作视觉验证证据。四项临时图片/视频在全部查看前后的 SHA-256、inode、大小、mtime、ctime、权限一致。

最终类型检查与全部 572 项测试通过（66 个测试文件）；Linux x64 的 `npm run package` 通过。首次打包受沙箱代理连接限制，允许网络访问后标准命令成功；未修改打包配置或新增依赖。

- [x] 播放前恢复音量/静音/倍速，切换后保留、损坏偏好降级和存储异常的会话保留：[video-preview.test.tsx](../../../tests/video-preview.test.tsx)，覆盖规格 7。音量复位问题修复前稳定失败。

播放器偏好使用实际 Electron 原生音量、静音和倍速控件验证：设置音量 0.98、静音及 1.5 倍速后，切换到图片再返回视频，三个值全部保持，应用本地偏好中也保存相同值。修复前同样操作的静音会恢复为 false。类型检查及全部 578 项测试通过。
