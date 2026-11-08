"""Opt-in native checks for saved keyboard modes; uses only the isolated harness."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.parse
import urllib.request

output=Path(sys.argv[1] if len(sys.argv)>1 else '/tmp/photography-vim-keys')
output.mkdir(parents=True,exist_ok=True)
port=os.environ.get('PHOTO_QA_CDP_PORT','9229');http_port=os.environ.get('PHOTO_QA_HTTP_PORT','9230')
session=f'vim-keys-{os.getpid()}';checks=[]
print(f'Owned browser session: {session}',flush=True)
def native(route,**args):return urllib.request.urlopen(f'http://127.0.0.1:{http_port}/{route}?'+urllib.parse.urlencode(args),timeout=15).read()
fixture=json.loads(native('fixture'));root=Path(fixture['root'])
assert root.parent==Path('/tmp') and root.name.startswith('photography-workbench-qa-')
def cli(*args):
 p=subprocess.run(['agent-browser','--session',session,'--cdp',port,*args],capture_output=True,text=True,timeout=30)
 if p.returncode:raise RuntimeError(p.stderr or p.stdout)
 return p.stdout
def js(code):return json.loads(cli('eval',code))
def check(name,value):
 checks.append({'check':name,'passed':bool(value)});(output/'checks.json').write_text(json.dumps(checks,ensure_ascii=False,indent=2)+'\n');assert value,name;print(name,'passed',flush=True)
def waitfor(code):
 for _ in range(100):
  if js(code):return
  time.sleep(.1)
 raise AssertionError('Timed out '+code)
def click(name):cli('find','role','button','click','--name',name,'--exact')
def press(key):cli('press',key)
def active_index():return js('Number(document.activeElement.dataset.gridIndex)')
def mode(value):
 press('Alt+6');cli('find','role','button','click','--name','键位方式');cli('click',f'input[name="keyboard-mode"][value="{value}"]');click('保存键位设置')
 waitfor('document.body.textContent.includes("键位设置已保存并生效")')
 check(f'{value} 模式已写入隔离设置',json.loads((root/'userdata'/'preferences.json').read_text())['keyboardMode']==value)
def inspect(name):
 for theme in ['dark','light']:
  js('document.documentElement.dataset.theme='+json.dumps(theme)+';true')
  for width,height in [(1440,900),(1280,800),(1080,680)]:
   native('size',width=width,height=height)
   check(f'{name} {theme} {width} 无横向溢出',js('document.documentElement.scrollWidth<=innerWidth+1'))
   if name=='vim-settings':
    check(f'{name} {theme} {width} 保存按钮在首屏可见',js('(()=>{const r=document.querySelector(".settings-card--keyboard button").getBoundingClientRect();return r.height>0&&r.top>=0&&r.bottom<=innerHeight})()'))
  audit=json.loads(cli('a11y','--json'))['data'];(output/f'{name}-{theme}-a11y.json').write_text(json.dumps(audit,ensure_ascii=False,indent=2)+'\n')
  check(f'{name} {theme} axe明确违规为零',audit['counts']['violations']==0)
  (output/f'{name}-{theme}.png').write_bytes(native('capture',width=1280,height=800))

press('Alt+2');waitfor('!!document.querySelector("[data-grid-index=\\"0\\"]")')
cli('focus','[data-grid-index="0"]');press('l')
check('默认标准模式不接管字母导航',active_index()==0)
mode('vim');inspect('vim-settings')
press('Alt+2');waitfor('document.querySelector(".browser-statusbar__keys").textContent.includes("hjkl")')
cli('focus','[data-grid-index="0"]');press('l');check('Vim l 选择右侧素材',active_index()==1)
columns=js('document.querySelector(".media-grid__row").children.length');press('j')
check('Vim j 按实际列数选片',active_index()==columns+1)
press('g');press('g');check('gg 回到第一项',active_index()==0)
press('Control+d');check('Ctrl+d 在网格向下翻半页',active_index()>=columns)
press('Control+u');check('Ctrl+u 返回第一项',active_index()==0)
press('Shift+G');check('G 到达未挂载末项且挂载有界',active_index()==599 and js('document.querySelectorAll(".media-card").length<100'))
press('/');check('斜杠聚焦文件名搜索',js('document.activeElement.getAttribute("aria-label")==="搜索当前目录"'))
cli('fill','[aria-label="搜索当前目录"]','IMG_0001');waitfor('document.querySelector("[data-kind=all] small").textContent==="1"')
press('Escape');check('搜索 Esc 保留筛选并返回素材',js('document.querySelector("[aria-label=\\"搜索当前目录\\"]").value==="IMG_0001"&&document.activeElement.classList.contains("media-card")'))
press('/');press('Control+a');press('Backspace')
waitfor('document.querySelector("[data-kind=all] small").textContent==="600"')
press('Escape');press('g');press('g')
press('Space');waitfor('!!document.querySelector(".file-preview-dialog")')
check('清除筛选后从首项打开完整预览序列',js('document.querySelector(".file-preview__position").textContent==="1 / 600"&&document.querySelector(".file-preview__identity code").textContent.endsWith("IMG_0000.JPG")'))
press('l');check('预览 l 切换到下一张',js('document.querySelector(".file-preview__identity code").textContent.endsWith("IMG_0001.JPG")'))
press('Shift+G');check('预览 G 到末项',js('document.querySelector(".file-preview__identity code").textContent.endsWith("IMG_0599.JPG")'))
press('g');press('g');check('预览 gg 回首项',js('document.querySelector(".file-preview__identity code").textContent.endsWith("IMG_0000.JPG")'))
press('q');waitfor('!document.querySelector(".file-preview-dialog")')
check('q 关闭预览并恢复网格焦点',js('document.activeElement.classList.contains("media-card")'))
click('挑选照片对比');cli('focus','[data-grid-index="0"]');press('Enter');press('l');press('Enter');click('开始对比')
waitfor('!!document.querySelector(".photo-comparison")');press('j')
check('多图预览 j 切换当前照片',js('document.querySelector(".photo-comparison__cell.is-active").getAttribute("aria-label").startsWith("对比照片 2")'))
press('g');press('g');check('多图预览 gg 回首项',js('document.querySelector(".photo-comparison__cell.is-active").getAttribute("aria-label").startsWith("对比照片 1")'))
press('q');waitfor('!document.querySelector(".photo-comparison")');click('结束挑选照片')
cli('focus','[role="treeitem"][aria-level="1"]');press('j');press('l')
waitfor('!!document.querySelector("[data-tree-name=已复核]")');press('j');press('h')
check('树的 j/l/h 只移动焦点与层级',js('document.activeElement.dataset.treeName==="中文子目录_晨光"&&document.querySelector("[data-kind=all] small").textContent==="600"'))
press('h');press('/');check('树中斜杠也能聚焦搜索',js('document.activeElement.getAttribute("aria-label")==="搜索当前目录"'))
press('Escape');inspect('vim-browser')
mode('standard');press('Alt+2');cli('focus','[data-grid-index="0"]');press('l')
check('切回标准模式立即停止字母导航',active_index()==0)
mode('vim');press('Alt+2');native('reload-renderer')
waitfor('!!document.querySelector(".browser-statusbar__keys")&&document.querySelector(".browser-statusbar__keys").textContent.includes("hjkl")')
cli('focus','[data-grid-index="0"]');press('l');check('重载后仍使用已保存的 Vim 模式',active_index()==1)
mode('standard');press('Alt+2')
