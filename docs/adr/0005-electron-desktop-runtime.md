# 采用 Electron 作为桌面运行框架

第一版采用 Electron，并以 TypeScript 编写主进程、预加载桥接及渲染进程代码，渲染界面采用 React，而不采用 Tauri、Qt 或 Flutter。Electron 能直接满足 Linux 桌面 GUI、本地目录访问、外部程序调用和应用打包需求；统一使用 TypeScript 能对 IPC 消息、归类计划与恢复记录进行静态类型检查，React 则用于组织素材列表、筛选、预览和任务状态等交互界面。代价是随应用分发 Chromium 与 Node.js，安装体积和基础内存占用通常高于 Tauri，并引入 TypeScript 编译和 React 状态管理复杂度。为限制文件操作权限，渲染进程启用沙箱和上下文隔离、关闭 Node.js 集成，只通过窄化且经过参数校验的 IPC 接口请求主进程执行目录扫描、文件移动、恢复和撤销。
