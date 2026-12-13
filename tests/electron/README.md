# 原生 Electron 工作台回归

要检查四种 Linux 发行包，可在 `npm run release:linux` 完成后运行 `bash tests/electron/check-linux-packages.sh`。此检查仅解包比对，无需桌面环境。工具清单见[构建与分发](../../docs/build.md)。

这些脚本是手动发起的集成检查，不属于 Vitest 的 jsdom 测试。需要 Linux、Python 3、已安装的 `agent-browser` CLI，以及可用显示环境或 Xvfb。

先执行 `npm run package` 生成生产资源。可直接验证 Linux x64 成品能否启动并生成缩略图。

```sh
xvfb-run -a -s '-screen 0 1600x1024x24' python3 tests/electron/check-package.py out/摄影素材管理-linux-x64/photography-file-management
```

成品检查使用临时 HOME 和独立的 XDG 配置目录，写入一张 PNG 样例，等待缩略图缓存生成 JPEG 后结束测试进程。下面的工作台检查使用仓库中的 Electron 加载生产资源，另行验证界面交互。

在一个终端运行以下命令启动隔离窗口。

```sh
xvfb-run -a node_modules/.bin/electron tests/electron/workbench-harness.cjs
```

已有可用的 X11 显示时，可直接运行 Electron 命令。`prepare-workbench-fixture.cjs` 在 Electron 启动前生成全新的 `/tmp/photography-workbench-qa-*`，包含隔离设置、600 张带 EXIF 的示例图片，以及对账、导入、归类、查重和混合格式夹具。不会读取或修改用户偏好与素材。`PHOTO_QA_SAMPLE=/absolute/sample.jpg` 可指定只读样例图片，脚本仅把其字节复制进临时目录；混合格式中的一秒视频需要 `/usr/bin/ffmpeg`。

在另一个终端运行：

```sh
python3 tests/electron/check-workbench.py /tmp/photography-workbench-results
```

检查覆盖六工作区的快捷键、1440×900 / 1280×800 深浅主题、axe 明确违规、125% / 150% 缩放下的单图工具栏、末行选片时 F9 重排与单图全选退出的焦点、连续十二轮缩略图/检查器/窗口重排，以及真实 IPC 生成的导入冲突计划与固定操作栏。对账使用 600 张图片的三位数后缀计数，检查深浅主题下已选/未选的对比度及空格键切换与焦点；避免单字符计数被 axe 判为无法确定。导入只扫描与生成计划，不执行复制；已有不同目标必须阻止最终确认。

另外可运行以下检查，各脚本分别保存 JSON 与实际原生截图：

```sh
python3 tests/electron/check-viewer.py /tmp/photography-viewer-results
python3 tests/electron/check-workflows.py /tmp/photography-workflow-results
python3 tests/electron/check-auxiliary.py viewer /tmp/photography-auxiliary-viewer
```

`check-viewer.py` 验证长 EXIF 字段几何、字段搜索、空结果、滚动固定搜索、原图模式、换图后的画面身份、检查器常驻、唯一开关、导航焦点及胶片条。`check-workflows.py` 必须连接新启动的隔离环境：先在受控属性读取中重载渲染器，检查系统菜单行隐藏、确认标题居中和报告中下拉框的键盘边界，验证旧查重扫描退出后新请求可开始，并验证元数据消费者取消互不打断；它以 SHA-256 完整校验实际复制四个合成文件、执行归类及撤销，检查逐文件报告与 JSON 导出、下一批确认中的旧撤销替换提示及取消，并核对来源和恢复后的字节、路径与 mtime；另向临时夹具补充 205 项，验证图库定位、导入路径编辑去重和焦点、归类网格焦点、独立检查器和用途栏、延时草稿临时收起与取消、F9、单图与网格往返、连续计划首尾、移动前预览、筛选与完整确认范围及清理确认分页；对账和查重的清理在受控暂停的根目录属性读取期间请求停止，检查进度、等待界面及所有文件不变，不实际删除素材。暂停只作用于隔离夹具根目录的 lstat，不代表真实介质延迟。新增检查在受控导入读取期间向本测试窗口渲染器发送 SIGKILL，验证主窗口自动重建渲染进程、接回原任务并安全停止，验证来源与目标不变；另用真实计划构造仅含合成文件的归类中断记录，检查恢复进度、重复操作门禁及回滚后的字节/mtime。清理停止报告通过历史查看和 JSON 导出验证。该故障注入不模拟主进程崩溃、断电或拔盘。`check-auxiliary.py viewer` 检查视频解码、损坏 RAW、未知格式、应用选择、2/3/4 图和大量体检报告。应用选择只检索和取消，不启动外部应用或保存关联。

目录对账首页先通过“打开目录”进入只读预览，检查尚未指定两侧、F9、末项定位、Delete 不触发清理，再采用当前目录作为 A 并直接选择 B。导入首页验证来源和目标重叠时不能扫描，更换目标后仍保留原预览，目标没有文件写入。

在首次扫描前与检查复制计划后，脚本分别经设置页返回素材导入。前一次检查保留两端路径且不启动扫描，后一次检查重新核对后的四个勾选、完整校验开关和旧计划失效。此时来源内容与修改时间必须不变，目标仍为空。导入网格、列表与单图均检查三种宽度和 axe 明确违规。归类另在 1080×680、150% 缩放下检查目录标签不会撑高整个窗口，底栏仍然可见。

工作流回归另覆盖普通目录列表与素材来源扫描：在隔离根目录属性读取暂停时重载窗口，放行后只有新框架能取得完整结果，旧来源扫描事件不能进入新任务。查重字节进度使用三份合成 2 MiB 文件，在每个真实哈希流的首个块后暂停，检查首个文件完成前的累计字节、长中文路径、深浅主题和停止后的素材完整性；此处的流暂停仅用于可重复观察，不代表真实磁盘耗时。

工作流回归还将隔离环境生成的 JPEG 缓存替换为符号链接和 FIFO，经真实 IPC 检查预览重建及用量刷新不受阻，并核对链接目标和原片字节、修改时间不变。只修改本次临时缓存，不操作用户缓存。

恢复检查须先关闭旧测试窗口，并以相应变量重新启动环境，再运行匹配的检查模式。例如：

```sh
PHOTO_QA_RECOVERY=classification xvfb-run -a node_modules/.bin/electron tests/electron/workbench-harness.cjs
# 另一终端
python3 tests/electron/check-auxiliary.py classification /tmp/photography-recovery-classification
```

可用模式为 `classification`、`import`、`settings`。前两者重试并放弃合成的损坏记录；设置模式核对备份字节后恢复默认值。脚本拒绝非 `/tmp/photography-workbench-qa-*` 环境。恢复页没有主题按钮，辅助检查直接切换根主题属性以验证同一套深浅令牌，随后还原；不把这种样式检查等同于偏好保存验证。

端口默认 CDP 9229、原生尺寸与截图服务 9230；需要更换时，两个终端使用相同的 `PHOTO_QA_CDP_PORT` 和 `PHOTO_QA_HTTP_PORT`。所有服务只用于隔离测试，运行后关闭测试窗口即可结束 Electron 与截图服务。结果保留 JSON 和截图；失败检查会返回非零退出码。axe 的 `incomplete` 仍需人工复核，零明确违规不等于完整无障碍认证。

拍摄参数与目录树效率的专门检查使用包含快门、光圈和 ISO 的样例，以及带直接素材和嵌套目录的中文文件夹。连接新启动的普通隔离环境运行：

```sh
python3 tests/electron/check-viewing-tree.py /tmp/photography-viewing-tree
python3 tests/electron/check-vim-keys.py /tmp/photography-vim-keys
```

`check-vim-keys.py` 需连接新启动的隔离环境，验证标准 / Vim 设置保存、即时生效与重载保留，以及真实键盘的 hjkl、gg/G、网格半页、搜索和返回、单图 / 多图预览与 q、目录树导航。键位设置和浏览状态均检查三种窗口尺寸与深浅主题、axe 明确违规；只写入隔离环境的应用偏好，不执行素材复制、移动或清理。

该检查不执行素材导入、归类或清理；在隔离夹具中补充本层零文件、素材与匹配/孤立附属文件、四十个子文件夹，验证双计数范围、素材网格口径、表头滚动固定和两列对齐。另验证未打开目录的数量、整行空白及无子目录占位的真实鼠标点击、单击进入保留展开状态且双击切换展开/收起、独立箭头折叠、树方向键、单图双击/旋转/焦点，以及浏览、四图、导入和对账的共享参数条。三种尺寸与深浅主题检查布局并保存原生截图和 axe 结果；主题样式直接切换根属性，偏好保存另由现有测试覆盖。

另覆盖浏览格式计数与活动条件、零结果清除、方向键按当前列数选片、End 跨虚拟行、空格预览关闭后的焦点，以及独立收起两侧面板和对比选择缩略图。专注网格、无结果及对比选择条分别保存深浅截图并检查 axe；每个状态额外检查 1080×680 最小窗口的布局，axe 在最小尺寸运行，以覆盖文字标签隐藏后的控件名称。

隔离环境的 `/report-export` 路由只将新的 JSON 导出路径排入原生保存对话框替身，路径始终位于当前临时夹具。不会接受任意外部导出位置。

应用选择使用夹具内的独立 XDG 应用目录，包含普通配置、普通配置链接、FIFO 及其链接、超大配置；不枚举用户应用目录。`check-auxiliary.py viewer` 核对真实列表只提供有效应用，并只检索与取消，不启动应用或保存关联。


`check-browser-trash.py` 验证浏览专属入口、Delete / Vim dd、默认取消焦点、唯一与歧义附属、主体/附属真实回收、同名 RAW 保留、大图连续选片、末项回退、深层滚动、筛选保留、报告及深浅主题 1440/1280/1080 布局与 axe。它实际回收本次生成的合成素材；必须使用隔离夹具与私有 `XDG_DATA_HOME`，不能连接日常用户窗口。

部分容器的 `/tmp` 与用户目录分属不同挂载，GIO 会拒绝在该内部挂载使用回收站。此时可在用户文件系统创建专用空夹具父目录，将 `TMPDIR` 和初始 `XDG_DATA_HOME` 指向其中，再启动本测试 harness；脚本用 `PHOTO_QA_FIXTURE_PARENT` 显式指定同一父目录。仍只允许带 `photography-workbench-qa-` 前缀的本次夹具，回收结果必须能在夹具或其父目录的私有 `desktop-home/Trash` 中核对字节。不得为通过测试而改用永久删除或模拟系统成功。


`check-browser-multiselect.py` 使用相同的私有夹具与系统回收站约束，验证 Ctrl/Shift 多选、跨虚拟行连选、双击保留勾选、操作条 Esc 焦点、筛选隐藏选择、100 项物理文件分页、批量确认取消、真实批量回收与报告、全部候选选中仍保留歧义附属、准备取消和执行前安全停止；同时核对其他素材字节、切换目录清空选择及三种尺寸/深浅主题/axe。可在 `check-browser-trash.py` 后运行，脚本根据当前夹具核对未处理素材，不依赖已由单文件回归移入的文件。


在全新夹具上设置 `PHOTO_QA_VIM_CONFIRM=1` 运行 `check-workflows.py`，会先通过设置启用 Vim，再以确认框已标记且可用的实际按钮为依据，使用 y/n 完成导入、归类、撤销和清理的确认/取消；同时检查应用搜索中的 y/n 保留输入、n 关闭应用选择、确认布局、复制/撤销字节与 mtime、清理安全停止及报告。该模式仍不触发真实永久删除，也不跳过确认条件。系统原生窗口继续使用系统按键。

## 写入后的停止与关闭保护

用新的隔离窗口运行 [check-stop-boundaries.py](check-stop-boundaries.py)。在第一个终端启动测试窗口，在第二个终端运行检查。

```sh
PHOTO_QA_BOUNDARIES=1 xvfb-run -a -s '-screen 0 1920x1200x24' node_modules/.bin/electron tests/electron/workbench-harness.cjs
```

```sh
python3 tests/electron/check-stop-boundaries.py /tmp/photography-stop-boundaries
```

窗口仅在启用该变量时暂停两个合成目录内的指定调用。导入在第一份副本已发布、第二份隐藏文件刚创建时暂停。归类在第一次实际移动后暂停。脚本分别检查普通重载、忽略缓存重载、关闭提示、导航锁、停止等待及结果，逐文件核对路径、字节与修改时间。导入须保留已发布副本并清除本次半成品，归类须回滚且不留下新撤销或恢复记录。

默认由测试窗口记录关闭提示的选项并返回默认值。若要检查原生系统对话框，在第一个终端同时设置 `PHOTO_QA_NATIVE_CLOSE=1`，使用可交互的 X11 显示。每次看到关闭提示时及时选择“继续导入”或“继续操作”。脚本随后通过应用内按钮请求停止。此检查不模拟拔卡或断电。
