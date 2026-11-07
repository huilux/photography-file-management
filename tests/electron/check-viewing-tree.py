"""Read-only native regression for exposure, viewer controls and visible folder counts."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.parse
import urllib.request

output=Path(sys.argv[1] if len(sys.argv)>1 else '/tmp/photography-viewing-tree')
output.mkdir(parents=True,exist_ok=True)
port=os.environ.get('PHOTO_QA_CDP_PORT','9229');http_port=os.environ.get('PHOTO_QA_HTTP_PORT','9230')
session=f'viewing-tree-{os.getpid()}';checks=[]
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
def inspect(name):
 for theme in ['dark','light']:
  if js('document.documentElement.dataset.theme')!=theme:
   js('document.documentElement.dataset.theme='+json.dumps(theme)+';true')
  for width,height in [(1440,900),(1280,800),(1080,680)]:
   native('size',width=width,height=height)
   check(f'{name} {theme} {width} 布局无溢出',js('document.documentElement.scrollWidth<=innerWidth+1'))
   if js('!!document.querySelector(".preview-exposure-strip")'):
    check(f'{name} {theme} {width} 拍摄参数在画布外',js('(()=>{const s=document.querySelector(".preview-exposure-strip").getBoundingClientRect(),c=document.querySelector(".compare-preview__canvas").getBoundingClientRect();return s.top>=c.bottom-1&&s.bottom<=innerHeight+1})()'))
  audit=json.loads(cli('a11y','--json'))['data'];(output/f'{name}-{theme}-a11y.json').write_text(json.dumps(audit,ensure_ascii=False,indent=2)+'\n')
  check(f'{name} {theme} axe明确违规为零',audit['counts']['violations']==0)
  (output/f'{name}-{theme}.png').write_bytes(native('capture',width=1280,height=800))

cli('press','Alt+2');waitfor('!!document.querySelector("[role=tree]")')
waitfor('document.querySelector(".folder-rail__children small").textContent==="3"')
check('未打开目录已显示数量且浏览仍在根',js('document.querySelectorAll("[role=treeitem]").length===2&&document.querySelector("[role=treeitem]").getAttribute("aria-selected")==="true"'))
point=js('(()=>{const r=document.querySelector("[aria-label=\\"打开文件夹 中文子目录_晨光\\"]").parentElement.getBoundingClientRect(),x=r.right-2,y=r.top+r.height/2;return {x,y,padding:document.elementFromPoint(x,y).classList.contains("folder-row")}})()')
check('目录行边缘空白具有可点击区域',point['padding'])
cli('mouse','move',str(point['x']),str(point['y']));cli('mouse','down');cli('mouse','up')
waitfor('document.querySelectorAll(".media-card").length===3')
check('真实单击行空白进入相应文件夹',js('document.querySelector("[aria-label=\\"打开文件夹 中文子目录_晨光\\"]").getAttribute("aria-current")==="location"'))
click('打开文件夹 photos');waitfor('document.querySelector("[data-kind=all] small").textContent==="600"')
click('打开文件夹 中文子目录_晨光')
waitfor('document.querySelectorAll(".media-card").length===3')
waitfor('document.querySelector(".folder-rail__children .folder-rail__children small").textContent==="1"')
point=js('(()=>{const r=document.querySelector("[data-tree-name=已复核] > .folder-row > .browser-tree-toggle").getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()')
cli('mouse','move',str(point['x']),str(point['y']));cli('mouse','down');cli('mouse','up')
waitfor('document.querySelectorAll(".media-card").length===1')
check('无子目录时真实单击空箭头位置也进入目录',js('document.querySelector("[aria-label=\\"打开文件夹 已复核\\"]").getAttribute("aria-current")==="location"'))
click('打开文件夹 中文子目录_晨光');waitfor('document.querySelectorAll(".media-card").length===3')
check('点击名称进入并展开，后代数量不含更深层',js('document.querySelectorAll("[role=treeitem]").length===3'))
js('document.querySelectorAll("[role=treeitem]")[1].focus();true');cli('press','ArrowLeft')
check('左键收起不切换当前网格',js('document.querySelectorAll("[role=treeitem]").length===2&&document.querySelectorAll(".media-card").length===3'))
cli('press','ArrowUp');check('上键只移动树焦点',js('document.activeElement.dataset.treePath==='+json.dumps(str(root/'photos'))))
cli('press','ArrowRight');cli('press','ArrowRight')
check('右键展开当前节点',js('document.querySelectorAll("[role=treeitem]").length===3'))
inspect('browser-tree-exposure')
cli('dblclick','[aria-label="打开文件夹 中文子目录_晨光"]')
check('真实双击名称保持进入与展开，不反向收起',js('document.querySelectorAll("[role=treeitem]").length===3&&document.querySelectorAll(".media-card").length===3'))
click('收起文件夹 中文子目录_晨光')
check('箭头收起层级但保留当前照片目录',js('document.querySelectorAll("[role=treeitem]").length===2&&document.querySelectorAll(".media-card").length===3'))
cli('dblclick','[aria-label="打开文件夹 中文子目录_晨光"]')
check('折叠后双击名称也稳定进入并展开',js('document.querySelectorAll("[role=treeitem]").length===3&&document.querySelectorAll(".media-card").length===3'))
click('打开文件夹 photos');waitfor('document.body.textContent.includes("IMG_0000.JPG")')
# Navigate beyond the mounted rows, then return through the same current-file selection.
check('格式快捷筛选显示当前目录数量与第一层范围',js('document.querySelector("[data-kind=all] small").textContent==="600"&&document.querySelector("[data-kind=image] small").textContent==="600"&&document.querySelector(".browser-result-summary").textContent.includes("不含子文件夹")'))
cli('focus','[data-grid-index="0"]');cli('press','ArrowRight')
columns=js('document.querySelector(".media-grid__row").children.length');cli('press','ArrowDown')
check('网格方向键按当前列数选片并移动焦点',js('Number(document.activeElement.dataset.gridIndex)==='+str(columns+1)+'&&document.activeElement.classList.contains("is-selected")'))
cli('press','End')
check('末项键跨越未挂载区域且保持挂载有界',js('document.activeElement.dataset.gridIndex==="599"&&document.querySelectorAll(".media-card").length<100&&document.querySelectorAll(".media-card[tabindex=\\"0\\"]").length===1'))
cli('press','Home');cli('press','Space');waitfor('!!document.querySelector(".file-preview-dialog")');click('下一项');cli('press','Escape')
waitfor('document.activeElement.classList.contains("media-card")')
check('空格预览关闭后回到当前照片并可继续键盘选片',js('document.activeElement.dataset.gridIndex==="1"'))
click('收起文件夹栏');cli('click','.browser-toolbar [aria-label="收起检查器"]')
check('双侧面板可收起并保留当前照片',js('getComputedStyle(document.querySelector(".folder-rail")).display==="none"&&!document.querySelector(".media-inspector")&&document.querySelector(".media-card.is-selected strong").textContent==="IMG_0001.JPG"'))
inspect('browser-focused-grid');click('展开文件夹栏');click('展开检查器')
cli('fill','[aria-label="搜索当前目录"]','IMG_0001')
check('格式数量随文件名条件更新，活动条件提供清除入口',js('document.querySelector("[data-kind=all] small").textContent==="1"&&document.querySelector("[aria-label=\\"当前筛选条件\\"]").textContent.includes("IMG_0001")'))
cli('click','[data-kind=video]');check('零结果仍可切换类型及清除筛选',js('document.body.textContent.includes("当前筛选下没有素材")'))
inspect('browser-filter-empty');click('清除全部筛选')
waitfor('document.querySelector("[data-kind=all] small").textContent==="600"')
check('清除全部恢复列表与搜索焦点',js('document.activeElement.getAttribute("aria-label")==="搜索当前目录"&&!document.querySelector("[aria-label=\\"当前筛选条件\\"]")'))
click('全窗口预览');waitfor('!!document.querySelector(".preview-exposure-strip")')
check('共用查看器直接显示快门光圈ISO',js('(()=>{const s=document.querySelector(".preview-exposure-strip").textContent;return s.includes("1/250 s")&&s.includes("F5.6")&&s.includes("400")})()'))
cli('dblclick','.compare-preview__canvas');waitfor('!!document.querySelector(".compare-preview__media--actual")')
click('放大');click('顺时针旋转 90°')
check('原图旋转保留放大比例',js('document.querySelector(".compare-preview__media--actual").style.transform.includes("scale(1.12)")'))
cli('dblclick','.compare-preview__canvas');check('再次双击回适应且保留旋转',js('document.querySelector(".compare-preview__media--fit").style.transform.includes("rotate(90deg)")'))
click('显示元数据');check('检查器也突出相同参数',js('document.querySelector(".preview-inspector [aria-label=拍摄参数]").textContent.includes("F5.6")'))
cli('click','.preview-inspector [aria-label="收起元数据"]')
check('关闭检查器焦点归还局部入口',js('document.activeElement.getAttribute("aria-label")==="显示元数据"'))
click('逆时针旋转 90°');inspect('single-viewer-exposure');cli('press','Escape')
click('挑选照片对比');js('[...document.querySelectorAll(".media-card")].slice(0,4).forEach(e=>e.click());true')
waitfor('document.querySelectorAll("img.comparison-chip__thumbnail").length===4')
check('对比选择条用四张缩略图核对已选画面',True);inspect('browser-compare-selection');click('开始对比')
waitfor('document.querySelectorAll(".preview-exposure-strip").length===4')
check('四图每张都显示自己的拍摄参数',js('[...document.querySelectorAll(".preview-exposure-strip")].every(e=>e.textContent.includes("400"))'))
inspect('comparison-exposure');cli('press','Escape')
cli('press','Alt+3');native('choose',fixture='import-source');click('选择素材来源 · 只读');native('choose',fixture='import-empty-target');click('选择拍摄批次目录 · 电脑');click('开始扫描')
waitfor('!!document.querySelector(".import-gallery")')
js('[...document.querySelectorAll(".import-gallery article")].find(e=>e.textContent.includes("FIRST.JPG")).dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));true')
waitfor('!!document.querySelector(".preview-exposure-strip")');check('导入快速预览复用相同参数与操作',True)
inspect('import-preview-exposure');cli('press','Escape')
cli('press','Alt+1');native('choose',fixture='reconcile-a');click('选择目录 A');native('choose',fixture='reconcile-b');click('选择目录 B')
js('[...document.querySelectorAll("[aria-label*=参与]")].filter(e=>e.getAttribute("aria-pressed")!=="true").forEach(e=>e.click());true')
click('开始对账');waitfor('document.querySelectorAll(".diff-row").length===3')
click('全部');js('document.querySelector(".diff-row--matched .diff-file").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));true')
waitfor('document.querySelectorAll(".preview-exposure-strip").length===2')
check('对账两侧均有独立拍摄参数',True)
cli('click','.preview-inspector [aria-label="收起元数据"]')
check('对账收起元数据返回本地入口',js('document.activeElement.classList.contains("reconcile-preview__metadata-toggle")'))
inspect('reconcile-preview-exposure');cli('press','Escape')
