# 实施计划

- `VideoPlaybackService` 维护最多 16 个随机临时 URL，以 O_RDONLY / O_NOFOLLOW / O_NONBLOCK 打开普通视频文件，核对计划外的显示身份及 ctime；支持 GET、HEAD 和单段 Range。返回 `FileHandle` 的流并在取消/释放时关闭，避免把大视频通过 IPC 复制到内存。
- 独立 `video-playback-ipc` 校验当前窗口主框架及输入；预加载只暴露打开视频和释放地址，不提供任意协议请求、文件内容读取或通用 IPC。
- 使用 `photo-video` 自定义协议的 secure / standard / stream 能力，不跳过 CSP。HTML 只为 media-src 增加这一协议。页面导航、崩溃、关闭释放地址，同时使仍在打开的请求失效。遵循 [ADR-0005](../../adr/0005-electron-desktop-runtime.md) 的沙箱和窄化桥接边界。
- 只允许当前窗口主框架请求全屏，其他浏览器权限（含相机、麦克风）保持拒绝。
- `VideoPreview` 明确点击后获取地址，原生 video 控件负责播放、进度、音量及全屏。加载、异常、重试可见；原生解码能力依平台而定，不能播放时保留系统应用入口，不添加自动转码。
- 共享画布对视频绕开图片变换；元数据观察改变实际文件描述时重建播放器并回到未播放状态。快速预览使用首尾焦点哨兵，在浏览器原生 Tab 遍历之后环回，避免抢走原生媒体控件内部的 Tab。
- 真实 Electron 使用独立配置与临时 H.264/AAC MP4 和损坏视频验证播放、跳转、键盘、退出及文件只读；类型检查和全量测试作为提交门禁。

实现依据：[Electron protocol](https://www.electronjs.org/docs/latest/api/protocol)，使用 `protocol.handle` 与流式媒体 scheme 注册。

- `video-settings` 持久保存播放器音量、静音、倍速和循环四个经过校验的标量；本地存储异常时使用会话内存。新媒体元素挂载时同步设置音量、默认播放速度及循环，loadedmetadata 再应用最新选择；原生 volumechange/ratechange 更新偏好。临时视频地址、播放进度及文件身份不写入此存储。

- 加载状态覆盖 URL 准备与媒体解码/缓冲两个阶段，由原生 canplay/playing/waiting/stalled/seeking/seeked 等事件更新；将网络 stalled 与实际 readyState 一起判断。忙碌状态立即更新，视频上方提示延迟 300 ms，快速读完取消定时器，保持控件可用。“返回海报”复用地址释放及媒体卸载路径，返回播放按钮焦点；不添加自动重试或把等待宣称为确定错误。

- 播放设置行位于原生视频之前，DOM 和显示顺序一致；CSS 网格为视频保留剩余空间，工具栏换行时不盖住原生控制栏。倍速与循环直接更新当前媒体属性并保存查看偏好；ratechange 同步实际速度，用仅监听 loop 属性的 MutationObserver 同步原生菜单的循环改动，卸载时断开。共享快捷键识别整个媒体控件区域，方向键及 Tab 不被文件导航抢走。返回按钮始终挂载，加载状态恢复不再移走用户焦点。
