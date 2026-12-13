"""Opt-in browser multi-select and batch cleanup checks against synthetic fixtures and a private system trash."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.parse
import urllib.request

output = Path(sys.argv[1] if len(sys.argv) > 1 else '/tmp/photography-browser-multiselect')
output.mkdir(parents=True, exist_ok=True)
port = os.environ.get('PHOTO_QA_CDP_PORT', '9229')
http_port = os.environ.get('PHOTO_QA_HTTP_PORT', '9230')
session = f'browser-multiselect-{os.getpid()}'
print(f'Owned browser session: {session}', flush=True)
checks = []
def native(route, **args):
 return urllib.request.urlopen(f'http://127.0.0.1:{http_port}/{route}?' + urllib.parse.urlencode(args), timeout=15).read()
fixture = json.loads(native('fixture'))
root = Path(fixture['root'])
parent = Path(os.environ.get('PHOTO_QA_FIXTURE_PARENT', '/tmp')).resolve()
assert root.parent == parent and root.name.startswith('photography-workbench-qa-')
folder = Path(fixture['paths']['browser-trash'])
assert folder.parent == root
before = {p.name: p.read_bytes() for p in folder.iterdir()}
def cli(*args):
 result = subprocess.run(['agent-browser', '--session', session, '--cdp', port, *args], capture_output=True, text=True, timeout=30)
 if result.returncode: raise RuntimeError(result.stderr or result.stdout)
 return result.stdout
def js(code): return json.loads(cli('eval', code))
def check(name, passed):
 checks.append({'check': name, 'passed': bool(passed)})
 (output / 'checks.json').write_text(json.dumps(checks, ensure_ascii=False, indent=2) + '\n')
 assert passed, name
 print(name, 'passed', flush=True)
def waitfor(code):
 for _ in range(80):
  if js(code): return
  time.sleep(.1)
 raise AssertionError('Timed out: ' + code)
def click(name): cli('find', 'role', 'button', 'click', '--name', name, '--exact')
def press(key): cli('press', key)
def search(value):
 cli('click', 'input[aria-label="搜索当前目录"]'); press('Control+a'); press('Backspace')
 if value: cli('fill', 'input[aria-label="搜索当前目录"]', value)
def inspect(name):
 for theme in ['dark', 'light']:
  js('document.documentElement.dataset.theme=' + json.dumps(theme) + ';true')
  for width, height in [(1440,900), (1280,800), (1080,680)]:
   native('size', width=width, height=height)
   check(f'{name} {theme} {width} 无横向溢出', js('document.documentElement.scrollWidth<=innerWidth+1'))
   if js('!!document.querySelector(".browser-trash-dialog")'):
    check(f'{name} {theme} {width} 确认按钮可见且在最上层', js('(()=>{const b=document.querySelector(".browser-trash-dialog .button--danger"),r=b.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()'))
  audit = json.loads(cli('a11y', '--json'))['data']
  (output / f'{name}-{theme}-a11y.json').write_text(json.dumps(audit, ensure_ascii=False, indent=2) + '\n')
  check(f'{name} {theme} axe明确违规为零', audit['counts']['violations'] == 0)
  (output / f'{name}-{theme}.png').write_bytes(native('capture', width=1280, height=800))

try:
 native('reload-renderer'); press('Alt+2'); waitfor('!!document.querySelector("[role=tree]")')
 press('Alt+6'); cli('find','role','button','click','--name','键位方式'); cli('click','input[name="keyboard-mode"][value="vim"]'); click('保存键位设置'); waitfor('document.body.textContent.includes("键位设置已保存并生效")'); press('Alt+2')
 native('choose', fixture='browser-trash'); click('更换浏览起点')
 waitfor('document.querySelector(".browser-current-path").textContent.includes("browser-trash")')
 click('多选素材'); search('shot-'); cli('click','.media-card[data-grid-index="0"]'); press('Shift+End')
 check('Shift 连选跨越未挂载的网格行', js('Number(document.querySelector(".browser-batch-tools strong").textContent.match(/已选 ([0-9]+)/)[1])>=200'))
 selected_before=js('document.querySelector(".browser-batch-tools strong").textContent')
 cli('dblclick','.media-card[tabindex="0"]'); waitfor('!!document.querySelector(".file-preview-dialog")'); press('Escape'); waitfor('!document.querySelector(".file-preview-dialog")')
 check('双击预览保留全部勾选', js('document.querySelector(".browser-batch-tools strong").textContent')==selected_before)
 click('清空选择'); press('Escape'); waitfor('!document.querySelector(".browser-batch-tools")&&document.activeElement.classList.contains("media-card")')
 check('操作条 Escape 退出并恢复网格焦点', True)
 click('多选素材'); search('shot-'); click('全选当前结果')
 check('批量全选包括未挂载的照片', js('Number(document.querySelector(".browser-batch-tools strong").textContent.match(/已选 ([0-9]+)/)[1])>=200&&document.querySelectorAll(".media-card").length<100'))
 click('将所选素材移入回收站'); waitfor('!!document.querySelector(".browser-trash-dialog .button--danger:not(:disabled)")')
 check('大批量确认只挂载一页物理文件', js('document.querySelectorAll(".browser-trash-files>li").length===100'))
 first_page=js('document.querySelector(".browser-trash-files").textContent')
 cli('click','[aria-label="回收文件下一页"]')
 check('确认分页可核对后续路径', js('document.querySelector(".browser-trash-files").textContent')!=first_page)
 inspect('batch-confirmation'); click('取消')
 check('取消批量确认不移动文件', all((folder/name).read_bytes()==data for name,data in before.items()))
 search('shot-002.JPG'); click('全选当前结果'); search('shot-003.JPG'); cli('click','.media-card')
 check('筛选隐藏选择明确计数', js('document.querySelector(".browser-batch-tools strong").textContent.includes("已选 2")&&document.querySelector(".browser-batch-tools strong").textContent.includes("1 项不在当前筛选")'))
 inspect('hidden-selection')
 cli('focus','.media-card[tabindex="0"]'); press('d'); press('d'); waitfor('!!document.querySelector(".browser-trash-dialog .button--danger:not(:disabled)")')
 check('确认同时包括隐藏和可见项', js('document.querySelector(".browser-trash-dialog").textContent.includes("shot-002.JPG")&&document.querySelector(".browser-trash-dialog").textContent.includes("shot-003.JPG")'))
 check('批量确认默认焦点取消', js('document.activeElement.textContent==="取消"'))
 press('y'); waitfor('!document.querySelector(".browser-trash-dialog")')
 check('真实回收全部所选主体', all(not (folder/name).exists() for name in ['shot-002.JPG','shot-003.JPG']))
 check('批量成功清空对应勾选并保留筛选', js('document.querySelector(".browser-batch-tools strong").textContent.includes("已选 0")&&document.querySelector("input[aria-label=搜索当前目录]").value==="shot-003.JPG"'))
 click('查看任务报告'); waitfor('!!document.querySelector(".task-report-dialog")')
 check('报告记录两个实际成功主体', js('document.querySelectorAll(".task-report-table tbody tr").length===2&&document.querySelector(".task-report-body").textContent.includes("浏览清理 · 完成")'))
 press('Escape')
 search('ambiguous'); click('全选当前结果'); click('将所选素材移入回收站'); waitfor('!!document.querySelector(".browser-trash-dialog .button--danger:not(:disabled)")')
 check('全部候选主体选中仍明确保留歧义附属', js('document.querySelector(".browser-trash-dialog").textContent.includes("将保留原位")'))
 cli('click','.browser-trash-dialog .button--danger'); waitfor('!document.querySelector(".browser-trash-dialog")')
 check('前一项删除形成新唯一归属也不追加回收', (folder/'ambiguous.xmp').read_bytes()==before['ambiguous.xmp'] and not (folder/'ambiguous.JPG').exists() and not (folder/'ambiguous.PNG').exists())
 search('shot-004.JPG'); click('全选当前结果'); search('shot-005.JPG'); cli('click','.media-card')
 native('hold-reads', fixture='browser-trash'); click('将所选素材移入回收站'); waitfor('!!document.querySelector(".preparation-status")')
 click('取消'); native('release-reads')
 check('取消准备保留两个待处理素材', all((folder/name).read_bytes()==before[name] for name in ['shot-004.JPG','shot-005.JPG']))
 click('将所选素材移入回收站'); waitfor('!!document.querySelector(".browser-trash-dialog .button--danger:not(:disabled)")')
 native('hold-reads', fixture='browser-trash'); cli('click','.browser-trash-dialog .button--danger'); waitfor('!!document.querySelector(".cleanup-status")')
 native('reload-renderer'); waitfor('!!document.querySelector(".window-operation-notice")')
 cli('click', '[aria-label="关闭窗口操作提示"]')
 check('确认层内可关闭重载提示并继续等待清理',js('!document.querySelector(".window-operation-notice")&&!!document.querySelector(".cleanup-status")'))
 click('停止清理'); native('release-reads'); waitfor('!document.querySelector(".browser-trash-dialog")')
 check('批量停止保留未处理勾选和完整字节', js('document.querySelector(".browser-batch-tools strong").textContent.includes("已选 2")&&document.querySelector(".browser-trash-result").textContent.includes("任务已停止")') and all((folder/name).read_bytes()==before[name] for name in ['shot-004.JPG','shot-005.JPG']))
 inspect('stopped-batch')
 deleted={'shot-002.JPG','shot-003.JPG','ambiguous.JPG','ambiguous.PNG'}
 check('其他主体与附属字节全部保持', all((folder/name).read_bytes()==data for name,data in before.items() if name not in deleted))
 private_trash=list((root/'desktop-home'/'Trash'/'files').glob('*'))+list((parent/'desktop-home'/'Trash'/'files').glob('*'))
 check('私有系统回收站保留实际文件内容', all(any(p.is_file() and p.read_bytes()==before[name] for p in private_trash) for name in deleted))
 native('choose',fixture='photos'); click('更换浏览起点'); waitfor('document.querySelector(".browser-current-path summary strong").textContent==="photos"')
 check('更换目录清空多选范围', not js('!!document.querySelector(".browser-batch-tools")'))
 press('Alt+6'); cli('find','role','button','click','--name','键位方式'); cli('click','input[name="keyboard-mode"][value="standard"]'); click('保存键位设置'); waitfor('document.body.textContent.includes("键位设置已保存并生效")'); press('Alt+2')
 print(f'{len(checks)} checks passed; evidence: {output}',flush=True)
finally:
 try: native('release-reads')
 except Exception: pass
 cli('close')
