"""Opt-in browser cleanup checks against synthetic fixtures and a private system trash."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.parse
import urllib.request

output = Path(sys.argv[1] if len(sys.argv) > 1 else '/tmp/photography-browser-trash')
output.mkdir(parents=True, exist_ok=True)
port = os.environ.get('PHOTO_QA_CDP_PORT', '9229')
http_port = os.environ.get('PHOTO_QA_HTTP_PORT', '9230')
session = f'browser-trash-{os.getpid()}'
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
 native('reload-renderer')
 press('Alt+2'); waitfor('!!document.querySelector("[role=tree]")')
 native('choose', fixture='browser-trash'); click('更换浏览起点')
 waitfor('document.querySelector(".browser-current-path").textContent.includes("browser-trash")&&document.querySelector(".browser-result-summary").textContent.includes("208 个素材")')
 search('shot-001.JPG'); waitfor('document.querySelector(".browser-result-summary").textContent.includes("1 个素材")')
 press('Delete'); check('搜索输入框 Delete 不打开确认', not js('!!document.querySelector(".browser-trash-dialog")'))
 cli('click', '.media-card'); press('Delete'); waitfor('!!document.querySelector(".browser-trash-dialog .button--danger:not(:disabled)")')
 check('默认焦点取消且列出唯一附属', js('document.activeElement.textContent==="取消"&&document.querySelector(".browser-trash-dialog").textContent.includes("shot-001.JPG.xmp")'))
 inspect('inspector-confirmation'); click('取消')
 check('取消保持主体与附属字节', all((folder / name).read_bytes() == before[name] for name in ['shot-001.JPG','shot-001.JPG.xmp']))
 search('ambiguous.JPG'); cli('click', '.media-card'); press('Delete'); waitfor('!!document.querySelector(".browser-trash-dialog .button--danger:not(:disabled)")')
 check('歧义附属明确保留', js('document.querySelector(".browser-trash-dialog").textContent.includes("将保留原位")&&document.querySelector(".browser-trash-dialog").textContent.includes("ambiguous.xmp")'))
 click('取消'); search('shot-'); click('图片 205')
 waitfor('document.querySelector(".browser-result-summary").textContent.includes("205 个素材")'); cli('dblclick', '.media-card[data-grid-index="0"]'); waitfor('!!document.querySelector(".file-preview-dialog")')
 press('Delete'); waitfor('!!document.querySelector(".browser-trash-dialog .button--danger:not(:disabled)")'); inspect('preview-confirmation')
 cli('click', '.browser-trash-dialog .button--danger')
 waitfor('document.querySelector(".file-preview__identity strong")?.textContent==="shot-002.JPG"')
 check('真实回收主体和唯一附属', not (folder / 'shot-001.JPG').exists() and not (folder / 'shot-001.JPG.xmp').exists())
 check('同名 RAW 与其附属保留', all((folder / name).read_bytes() == before[name] for name in ['shot-001.RW2','shot-001.xmp']))
 private_trash = list((root / 'desktop-home' / 'Trash' / 'files').glob('*')) + list((parent / 'desktop-home' / 'Trash' / 'files').glob('*'))
 check('系统回收站保留已移入文件字节', all(any(p.read_bytes() == before[name] for p in private_trash if p.is_file()) for name in ['shot-001.JPG','shot-001.JPG.xmp']))
 check('大图保留筛选并显示真实结果', js('document.querySelector("input[aria-label=\\"搜索当前目录\\"]").value==="shot-"&&document.querySelector(".file-preview-dialog .browser-trash-result").textContent.includes("2 个文件")'))
 inspect('preview-after-trash'); click('查看任务报告'); waitfor('!!document.querySelector(".task-report-dialog")')
 check('报告显示在大图之上并且关闭按钮能收到点击', js("""(()=>{
 const b=document.querySelector('.task-report-dialog [data-viewer-close]'),r=b.getBoundingClientRect();
 return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
 })()"""))
 check('浏览清理报告包含真实主体和附属结果', js('document.querySelector(".viewer-dialog").textContent.includes("浏览清理 · 完成")&&document.querySelector(".viewer-dialog").textContent.includes("附属文件")'))
 press('Escape'); press('Escape'); waitfor('!document.querySelector(".file-preview-dialog")')
 press('Alt+6'); cli('find', 'role', 'button', 'click', '--name', '键位方式'); cli('click', 'input[name="keyboard-mode"][value="vim"]'); click('保存键位设置'); waitfor('document.body.textContent.includes("键位设置已保存并生效")'); press('Alt+2')
 waitfor('!!document.querySelector(".media-card")'); cli('click', '.media-card'); press('d')
 check('单个 d 不打开确认', not js('!!document.querySelector(".browser-trash-dialog")'))
 press('d'); waitfor('!!document.querySelector(".browser-trash-dialog")'); press('n')
 check('Vim dd 只打开确认', len(list(folder.iterdir())) == len(before) - 2)
 press('d'); press('d'); waitfor('!!document.querySelector(".browser-trash-dialog .button--danger:not(:disabled)")')
 check('Vim 确认层显示 y/n 提示且默认取消',js('document.activeElement.textContent==="取消"&&document.querySelector(".browser-trash-dialog").textContent.includes("核对完成后确认")'))
 press('Enter'); waitfor('!document.querySelector(".browser-trash-dialog")')
 check('默认 Enter 取消且未移动素材',len(list(folder.iterdir()))==len(before)-2)
 search('shot-'); click('图片 204'); cli('click', '.media-card'); press('End')
 waitfor('document.activeElement.dataset.gridIndex==="203"'); top = js('document.querySelector(".media-grid").scrollTop')
 press('d'); press('d'); waitfor('!!document.querySelector(".browser-trash-dialog .button--danger:not(:disabled)")'); press('y')
 waitfor('document.querySelector(".media-inspector__title strong")?.textContent==="shot-204.JPG"')
 check('深层删除保持滚动位置', js('document.querySelector(".media-grid").scrollTop') > top - 500)
 check('删除后的当前照片完整可见', js('(()=>{const a=document.activeElement.getBoundingClientRect(),g=document.querySelector(".media-grid").getBoundingClientRect();return a.top>=g.top-1&&a.bottom<=g.bottom+1})()'))
 check('删除后仍可继续键盘选片', js('document.activeElement.classList.contains("media-card")'))
 check('末项删除选择前一项且筛选保留', js('document.querySelector("input[aria-label=\\"搜索当前目录\\"]").value==="shot-"&&document.querySelector(".browser-result-summary").textContent.includes("203 个素材")'))
 check('其余合成素材字节保持', all((folder/name).read_bytes()==data for name,data in before.items() if name not in ['shot-001.JPG','shot-001.JPG.xmp','shot-205.JPG']))
 inspect('browser-after-trash')
 press('Alt+6'); cli('find', 'role', 'button', 'click', '--name', '键位方式'); cli('click', 'input[name="keyboard-mode"][value="standard"]'); click('保存键位设置'); waitfor('document.body.textContent.includes("键位设置已保存并生效")'); press('Alt+2')
 print(f'{len(checks)} checks passed; evidence: {output}', flush=True)
finally:
 cli('close')
