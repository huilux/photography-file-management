const shortcuts = [
  ['快捷键速查', 'F1', '', '打开速查表，按 Esc 关闭。'],
  ['浏览面板', 'F9', '', '隐藏文件夹栏与检查器，再按一次恢复。'],
  ['网格 / 单图', 'G / E', '', '仅标准模式可用。Vim 模式保留 G 跳至末项。'],
  ['素材搜索', 'Ctrl+F', '/', '按 Esc 返回素材，保留筛选条件。'],
  ['目录导航', 'Alt+← / → / ↑', '', '后退、前进或进入上级目录。只能在浏览起点内导航。'],
  ['文件定位', 'Ctrl+F', '', '导入图库、归类主体和查重结果中定位文件。↑ ↓ 切换匹配，Enter 移至该文件。'],
  ['核对明细', 'Ctrl+F', '', '在复制计划、移动计划或对账结果中搜索。Esc 清空搜索。'],
  ['长列表', 'Home / End', '', '首尾定位。用 ↑ ↓ 逐项移动，用 PgUp / PgDn 按屏移动。'],
  ['导入选片', '空格 / Shift+空格', '', '切换当前文件，或从上次勾选处连续选择或取消。'],
  ['网格与目录树', '← ↓ ↑ →', 'h j k l', '左、下、上、右。目录树中左右收起或展开。'],
  ['首项 / 末项', 'Home / End', 'gg / G', '用于网格和目录树。Vim 模式也适用于单图和多图预览。'],
  ['网格翻页', 'PgUp / PgDn', 'Ctrl+u / Ctrl+d', '上翻或下翻。Vim 模式中的 Ctrl 组合键每次翻半页。'],
  ['勾选当前结果', 'Ctrl+A', '', '进入网格多选，替换之前的勾选。文本框内只选择文字。'],
  ['连续勾选', 'Shift+方向键', '', '按当前顺序选择一段。按 Esc 结束多选并清空勾选。'],
  ['打开大图', 'Enter / 空格', '', '多选时用空格勾选。挑选对比时两个键都切换选择。'],
  ['切换预览照片', '← / →', 'h k / j l', '上一项或下一项。'],
  ['查看细节', '0 / 1', '', '适应窗口或 100%。RAW 使用内嵌预览。'],
  ['缩放照片', '+ / −', '', '放大或缩小照片。等号键也可放大。'],
  ['旋转照片', 'R', '', '顺时针旋转当前图。单图可用 Shift+R 反向旋转。'],
  ['关闭预览', 'Esc', 'q', '全屏时先按 Esc 退出全屏。'],
  ['浏览清理', 'Delete', 'dd', '多选包含筛选外的勾选，大图只针对当前文件。核对后再执行。'],
  ['确认弹窗', 'Enter / Esc', 'y / n', 'Enter 激活当前按钮。y 确认、n 取消，仍需满足确认条件。'],
  ['保存设置', 'Ctrl+S', '', '仅保存当前设置模块。'],
];

export function SettingsKeyboardGuide() {
  return (
    <table className="keyboard-shortcuts-table">
      <caption>常用快捷键</caption>
      <thead>
        <tr>
          <th scope="col">操作</th>
          <th scope="col">标准</th>
          <th scope="col">Vim 额外键位</th>
          <th scope="col">说明</th>
        </tr>
      </thead>
      <tbody>
        {shortcuts.map(([action, standard, vim, description]) => (
          <tr key={action}>
            <th scope="row">{action}</th>
            <td>
              <kbd>{standard}</kbd>
            </td>
            <td>{vim ? <kbd>{vim}</kbd> : '—'}</td>
            <td>{description}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
