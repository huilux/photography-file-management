"""Opt-in real workflows on fresh synthetic workbench-harness fixtures only."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.parse
import urllib.request

output=Path(sys.argv[1] if len(sys.argv)>1 else '/tmp/photography-workflow-results');output.mkdir(parents=True,exist_ok=True)
session=f'workflow-qa-{os.getpid()}'
port=os.environ.get('PHOTO_QA_CDP_PORT','9229');http_port=os.environ.get('PHOTO_QA_HTTP_PORT','9230')
checks=[]
vim_confirm=os.environ.get('PHOTO_QA_VIM_CONFIRM')=='1'
print(f'Owned browser session: {session}',flush=True)
def native(route,**args):return urllib.request.urlopen(f'http://127.0.0.1:{http_port}/{route}?'+urllib.parse.urlencode(args),timeout=15).read()
fixture=json.loads(native('fixture'));root=Path(fixture['root'])
assert root.name.startswith('photography-workbench-qa-') and root.parent==Path('/tmp'), 'Only isolated synthetic fixtures are allowed'
paths={name:Path(value) for name,value in fixture['paths'].items()}
assert not any(paths['import-empty-target'].iterdir()), 'Restart the fixture harness before this workflow run'
def cli(*args):
 p=subprocess.run(['agent-browser','--session',session,'--cdp',port,*args],capture_output=True,text=True,timeout=30)
 if p.returncode:raise RuntimeError(p.stderr or p.stdout)
 return p.stdout
def js(code):return json.loads(cli('eval',code))
def check(name,value):
 checks.append({'check':name,'passed':bool(value)});(output/'checks.json').write_text(json.dumps(checks,ensure_ascii=False,indent=2)+'\n');assert value,name;print(name,'passed',flush=True)
def click(text):
 if vim_confirm:
  marker=js('(()=>{const d=[...document.querySelectorAll("[role=dialog][aria-modal=true]")].at(-1);const b=[...(d?.querySelectorAll("[data-confirmation-confirm],[data-confirmation-cancel]")??[])].find(b=>b.textContent.trim()==='+json.dumps(text)+');return b?b.hasAttribute("data-confirmation-confirm")?"y":"n":""})()')
  if marker:
   waitfor('(()=>{const d=[...document.querySelectorAll("[role=dialog][aria-modal=true]")].at(-1);return [...(d?.querySelectorAll("[data-confirmation-confirm],[data-confirmation-cancel]")??[])].some(b=>b.textContent.trim()==='+json.dumps(text)+'&&!b.matches(":disabled"))})()')
   js('(()=>{[...document.querySelectorAll("[role=dialog][aria-modal=true]")].at(-1).querySelector("[data-confirmation-cancel]").focus();return true})()')
   cli('press',marker);check('Vim '+marker+' · '+text,True);return
 js('(()=>{const e=[...document.querySelectorAll("button")].find(e=>e.textContent.trim()==='+json.dumps(text)+');if(!e||e.disabled)throw new Error("Unavailable button");e.click();return true})()')

def waitfor(code):
 for _ in range(60):
  if js("Boolean("+code+")"):return
  time.sleep(.1)
 raise AssertionError('Timed out: '+code)
def choose(name,selector):native('choose',fixture=name);cli('click',selector);time.sleep(.2)
def inspect(name):
 for width,height in [(1440,900),(1280,800),(1080,680)]:
  native('size',width=width,height=height)
  check(f'{name} {width} 无横向溢出',js('document.documentElement.scrollWidth<=document.documentElement.clientWidth+1'))
  if name.endswith('-plan'):
   check(f'{name} {width} 搜索、明细和底部操作各自可见',js("""(()=>{
    const box=selector=>document.querySelector(selector).getBoundingClientRect();
    const filter=box('.plan-navigation'), find=box('.plan-find'), list=box('.plan-scroll'), actions=box('.plan-stage .stage-actions');
    const planned=box('.plan-content').width;
    return (planned<730||Math.abs(filter.y-find.y)<1) && box('.plan-find input').width>=72 &&
      Math.max(filter.bottom,find.bottom)<=list.y && list.height>=220 && list.bottom<=actions.top+1 && actions.bottom<=innerHeight+1;
   })()"""))
 (output/f'{name}.png').write_bytes(native('capture',width=1280,height=800))
 audit=json.loads(cli('a11y','--json'))['data'];(output/f'{name}-a11y.json').write_text(json.dumps(audit,ensure_ascii=False,indent=2)+'\n')
 check(f'{name} axe 明确违规为零',audit['counts']['violations']==0)
def manifest(directory):return {str(p.relative_to(directory)):(hashlib.sha256(p.read_bytes()).hexdigest(),p.stat().st_mtime_ns) for p in directory.rglob('*') if p.is_file()}


waitfor('!!document.querySelector(".app-shell")')
check('主窗口不显示系统菜单行',not json.loads(native('renderer-state'))['menuVisible'])

if vim_confirm:
 cli('press','Alt+6');cli('find','role','button','click','--name','键位方式');cli('click','input[name="keyboard-mode"][value="vim"]');click('保存键位设置');waitfor('document.body.textContent.includes("键位设置已保存并生效")')
 cli('press','Alt+2');waitfor('!!document.querySelector(".media-card")');cli('dblclick','.media-card[data-grid-index="0"]');waitfor('!!document.querySelector(".file-preview-dialog")')
 cli('find','role','button','click','--name','更多操作','--exact')
 cli('find','role','menuitem','click','--name','选择打开应用','--exact');waitfor('!!document.querySelector(".application-picker__default:not(:disabled)")')
 cli('fill','[aria-label="搜索应用"]','y n');check('Vim 应用搜索保留 y/n 输入',js('document.querySelector("[aria-label=搜索应用]").value==="y n"&&!!document.querySelector(".application-picker")'))
 click('取消');waitfor('!document.querySelector(".application-picker")');check('Vim n 取消应用选择保留预览',js('!!document.querySelector(".file-preview-dialog")'));cli('press','Escape')

# Directory reads and source scans belong to their original renderer frame.
native('hold-reads',fixture='task-source')
js("photography.listDirectory(%s,[],crypto.randomUUID()).catch(()=>undefined);true"%json.dumps(str(paths['task-source'])))
for _ in range(60):
 if json.loads(native('read-state'))['count']:break
 time.sleep(.05)
assert json.loads(native('read-state'))['count'], 'Directory read did not reach its gate'
cli('reload');waitfor("!!document.querySelector('.sidebar')")
js("window.newDirectoryRead='pending';photography.listDirectory(%s,[]).then(v=>{window.newDirectoryRead=v.files.length},e=>{window.newDirectoryRead=e.message});true"%json.dumps(str(paths['task-source'])))
native('release-reads');waitfor("window.newDirectoryRead!=='pending'")
check('原生重载后目录读取使用新框架并返回完整列表',js("window.newDirectoryRead===2"))
source_before=manifest(paths['task-source']);native('hold-reads',fixture='task-source')
js("photography.startImportScan({scanId:crypto.randomUUID(),sourceRoot:%s,destinationRoot:%s,includeHidden:false}).catch(()=>undefined);true"%(json.dumps(str(paths['task-source'])),json.dumps(str(paths['task-target']))))
for _ in range(60):
 if json.loads(native('read-state'))['count']:break
 time.sleep(.05)
assert json.loads(native('read-state'))['count'], 'Source scan did not reach its gate'
cli('reload');waitfor("!!document.querySelector('.sidebar')")
js("""(()=>{window.ownerScanId=crypto.randomUUID();window.ownerScanEvents=[];window.ownerScanOff=photography.onImportScanEvent(e=>{window.ownerScanEvents.push({scanId:e.scanId,type:e.type})});photography.startImportScan({scanId:window.ownerScanId,sourceRoot:%s,destinationRoot:%s,includeHidden:false}).catch(e=>{window.ownerScanError=e.message});return true})()"""%(json.dumps(str(paths['task-source'])),json.dumps(str(paths['task-target']))))
native('release-reads');waitfor("window.ownerScanEvents.some(e=>e.type==='complete')||!!window.ownerScanError")
check('原生来源扫描重载隔离旧事件',js("!window.ownerScanError&&window.ownerScanEvents.every(e=>e.scanId===window.ownerScanId)&&window.ownerScanEvents.some(e=>e.type==='complete')"))
js("photography.cancelImportScan(window.ownerScanId);window.ownerScanOff();true")
check('来源扫描取消与重载保持原片字节和修改时间',manifest(paths['task-source'])==source_before and not any(paths['task-target'].iterdir()))

# Hold one read across a real renderer reload, then admit the new frame's scan.
native('hold-reads',fixture='duplicates')
js("""(()=>{window.scanObserved=false;photography.onDuplicateScanProgress(()=>{window.scanObserved=true});photography.scanDuplicates({scanId:crypto.randomUUID(),root:%s,extensions:['JPG'],includeHidden:false}).catch(()=>undefined);return true})()"""%json.dumps(str(paths['duplicates'])))
waitfor('window.scanObserved===true');cli('reload');waitfor("!!document.querySelector('.sidebar')")
js("""(()=>{window.restartedScan='pending';photography.scanDuplicates({scanId:crypto.randomUUID(),root:%s,extensions:['JPG'],includeHidden:false}).then(()=>{window.restartedScan='done'},e=>{window.restartedScan=e.message});return true})()"""%json.dumps(str(paths['duplicates'])))
check('新窗口等待旧扫描读取退出',js("window.restartedScan==='pending'"));native('release-reads');waitfor("window.restartedScan!=='pending'")
check('重载后查重扫描可重新开始',js("window.restartedScan==='done'"))
metadata_sample=str(next(paths['import-source'].rglob('*.JPG')))
metadata_cancel=js("""(async()=>{const a=crypto.randomUUID(),b=crypto.randomUUID();const first=photography.getMetadata(%s,a).then(()=>false,()=>true);const second=photography.getMetadata(%s,b);await photography.cancelMetadata(a);return {cancelled:await first,path:(await second).path}})()"""%(json.dumps(metadata_sample),json.dumps(metadata_sample)))
check('取消一个元数据消费者不打断另一个读取',metadata_cancel['cancelled'] and metadata_cancel['path']==metadata_sample)

# Entry navigation uses the same real, read-only directory listing as the
# browser, but a highlighted directory is not yet an operation scope.
cli('press','Alt+1')
choose('reconcile-a','.entry-placeholder .button')
waitfor('document.querySelector(".entry-canvas img")?.naturalWidth > 0')
check('对账首页预览不自动指定任何一侧',js('document.querySelectorAll(".entry-task .path-picker .is-empty").length===2 && document.querySelector(".entry-footer .button--primary").disabled'))
cli('focus','.entry-loupe')
cli('press','End');waitfor('document.querySelector(".entry-position").textContent==="4 / 4"')
cli('press','Delete')
check('入口不发起回收或清理',js('!document.querySelector("[aria-modal=true]")'))
cli('press','F9');waitfor('document.querySelector(".folder-workbench").dataset.task==="false"')
cli('press','F9');waitfor('document.querySelector(".folder-workbench").dataset.task==="true"')
check('切换面板保留当前预览',js('document.querySelector(".entry-position").textContent==="4 / 4"'))
click('设为目录 A');waitfor('!!document.querySelector(".reconcile-side--a .extension-tag")')
choose('reconcile-b','[aria-label="选择目录 B"]')
waitfor('!!document.querySelector(".reconcile-side--b .extension-tag")')
check('读取 B 后保留明确指定的 A',js('document.querySelector(".reconcile-side--a .entry-path-name").innerText==="reconcile-a" && document.querySelector(".reconcile-side--b .entry-path-name").innerText==="reconcile-b"'))
inspect('reconcile-entry')
js("[...document.querySelectorAll('[aria-label*=\"参与\"]')].filter(e=>e.getAttribute('aria-pressed')!=='true').forEach(e=>e.click());true")
click('开始对账');waitfor("document.querySelectorAll('.diff-row').length===3")
check('对账实际展示两侧差异与命名冲突',js("document.querySelectorAll('.diff-row--conflict').length===1&&document.querySelectorAll('.diff-row--only-a').length===1&&document.querySelectorAll('.diff-row--only-b').length===1"));inspect('reconcile-results')
click('全部');js("document.querySelector('.diff-row--matched .diff-file').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));true")
waitfor("!!document.querySelector('.preview-overlay')");check('对账双图隔离背景',js("document.querySelector('.sidebar').inert"));inspect('reconcile-viewer');cli('press','Escape')
cli('press','Alt+3');choose('import-source','[aria-label="选择素材来源 · 只读"]')
waitfor('!!document.querySelector(".entry-canvas img")')
click('设为批次目录')
check('来源目标重叠时显示原因并阻止扫描',js('document.querySelector(".entry-footer [role=alert]").innerText.includes("互相包含") && document.querySelector(".entry-footer .button--primary").disabled'))
choose('import-empty-target','[aria-label="更换拍摄批次目录 · 电脑"]')
check('选择目标仍预览来源，未向空目录写入文件',js('document.querySelector(".entry-location").innerText.includes("import-source") && !document.querySelector(".import-gallery")') and not any(paths['import-empty-target'].iterdir()))
inspect('import-entry')
cli('press','Alt+6');waitfor('!!document.querySelector(".settings-sidebar")')
cli('press','Alt+3');waitfor('!!document.querySelector(".import-path-step")')
check('未扫描时切换工作区保留两个路径，不自行扫描',js('''document.querySelectorAll('.import-path-step button[aria-label^="更换"]').length===2 &&
 !document.querySelector('.import-gallery,.import-scan-stage')'''))
click('开始扫描');waitfor("!!document.querySelector('[aria-label=\"选择文件夹 来源根目录\"]')")
check('导入只有一行折叠路径且无编号栏',js('!document.querySelector(".workflow-stepper") && document.querySelectorAll(".copy-route").length===1'))
cli('click','.import-path-toggle')
waitfor('!!document.querySelector(".import-path-step")')
check('更改路径只显示一对来源和目标',js('!document.querySelector(".copy-route") && document.querySelectorAll(".import-path-step .path-picker").length===2'))
cli('click','.import-path-toggle')
waitfor('document.activeElement.matches(".copy-route .import-path-toggle")')
cli('click','[aria-label="选择文件夹 来源根目录"]');cli('check','[aria-label="完整内容校验（SHA-256）"]');inspect('import-selection')
cli('click','[aria-label="列表视图"]');waitfor('!!document.querySelector(".import-gallery.is-list")');inspect('import-list')
cli('click','[aria-label="单图视图"]');waitfor('!!document.querySelector(".browser-single-view")');inspect('import-single')
cli('click','[aria-label="网格视图"]');waitfor('document.activeElement.matches(".import-file-card.is-selected")')
before=manifest(paths['import-source'])
click('检查复制计划');waitfor("!!document.querySelector('.import-plan')")
cli('press','Alt+6');waitfor('!!document.querySelector(".settings-sidebar")')
cli('press','Alt+3');waitfor('!!document.querySelector(".import-gallery")')
check('从计划页切回只恢复复核后的四个勾选和校验选项',js('''document.querySelector(".import-selection-summary").innerText.includes("已选 4 个文件") &&
 document.querySelector('[aria-label="完整内容校验（SHA-256）"]').checked && !document.querySelector(".import-plan,[aria-modal=true]")'''))
check('切换与核对不修改来源或目标',manifest(paths['import-source'])==before and not any(paths['import-empty-target'].iterdir()))
click('检查复制计划');waitfor("!!document.querySelector('.import-plan')");inspect('import-plan')
click('最终确认')
check('确认图标与两行标题的中点对齐', js('''(()=>{
 const rect=selector=>document.querySelector('.confirmation-heading '+selector).getBoundingClientRect();
 const icon=rect('svg'), lines=rect('div');
 return Math.abs(icon.top+icon.height/2-lines.top-lines.height/2)<1;
})()'''))
click('复制 4 个文件');waitfor("!!document.querySelector('.import-result')")
check('复制后来源内容及修改时间不变',manifest(paths['import-source'])==before)
check('四个副本字节一致',all((paths['import-empty-target']/name).read_bytes()==(paths['import-source']/name).read_bytes() for name in before));inspect('import-result')
click('查看任务报告');waitfor("document.querySelectorAll('.task-report-table tbody tr').length===4")
cli('click','.task-report-pagination select')
waitfor('!!document.querySelector(".task-report-pagination select:open")')
check('结果选项跟随应用主题和实际结果',js('''(()=>{
 const select=document.querySelector('.task-report-pagination select');
 return getComputedStyle(select).appearance==='base-select' && select.options.length===2
    && select.options[1].textContent.includes('已复制') && select.options[1].textContent.includes('4');
})()'''))
cli('press','Escape')
waitfor('!document.querySelector("select:open")')
check('Esc 收起选项后报告仍然打开',js('!!document.querySelector(".task-report-dialog")'))
check('导入报告记录四个完整校验副本',js("document.querySelectorAll('.task-report-table tbody tr').length===4&&document.querySelector('.task-report-body').textContent.includes('SHA-256 完整内容校验')"));inspect('import-report')
exported=Path(native('report-export').decode());click('导出报告（JSON）');waitfor("document.body.textContent.includes('报告已导出')")
report=json.loads(exported.read_text());check('导出包含全部文件与校验结果',len(report['files'])==4 and all(row['verification']=='sha256' and row['status']=='copied' for row in report['files']))
check('报告导出不改变来源',manifest(paths['import-source'])==before);cli('press','Escape')
cli('press','Alt+4');native('choose',fixture='classification');click('选择素材目录');waitfor("!!document.querySelector('.classification-purpose-layout')")
inspect('classification-source')
native('size',width=1080,height=680)
native('zoom',factor=1.5)
try:
 waitfor('innerWidth===720')
 check('放大后普通用途标签不会撑高窗口，底栏可见',js("""(()=>{
  const labels=[...document.querySelectorAll('.purpose-badge > .purpose-badge--ordinary:only-child')];
  return labels.length>0 && labels.every(el=>el.getBoundingClientRect().height<=1.1) &&
    document.documentElement.scrollHeight<=innerHeight+1 &&
    document.querySelector('.classification-source-actions').getBoundingClientRect().bottom<=innerHeight+1;
 })()"""))
finally:
 native('zoom',factor=1)
 native('size',width=1280,height=800)
check('归类检查器只负责查看，底栏保留用途与范围',js('''(()=>{
 const actions=document.querySelector('.classification-source-actions');
 return !document.querySelector('.workflow-stepper') && !!actions.querySelector('[aria-label=素材用途]') &&
 !!actions.querySelector('[aria-label=修改用途的对象]') && !document.querySelector('.subject-inspector [aria-label=素材用途]');
})()'''))
cli('select','select[aria-label=素材用途]','new')
waitfor('document.activeElement.ariaLabel==="延时拍摄名称"')
check('新建延时组默认只需填写组名',js('!document.querySelector(".group-options").open && !document.querySelector("[aria-label=连续编号用于视频]").checked'))
cli('fill','[aria-label=延时拍摄名称]','候选草稿')
cli('press','Escape')
waitfor('!document.querySelector(".group-popover")')
cli('click','.group-pending')
check('重新打开保留未提交的组名',js('document.querySelector("[aria-label=延时拍摄名称]").value==="候选草稿"'))
cli('click','[aria-label=取消编辑延时组]')
check('取消延时编辑不生成用途或执行计划',js('!document.querySelector(".group-browser,.plan-stage,.purpose-badge--timelapse")'))
check('归类当前目录和下一步常驻',js("(()=>{const a=document.querySelector('.classification-source-actions').getBoundingClientRect(),p=document.querySelector('.classification-purpose-editor').getBoundingClientRect(),h=document.querySelector('.classification-journey>.path-picker').getBoundingClientRect();return a.bottom<=innerHeight+1&&p.bottom<=a.top+1&&h.top>=0&&h.bottom<=p.top+1})()"))
before=manifest(paths['classification']);click('配置归类规则');click('生成可编辑的建议');click('检查移动计划');waitfor("document.body.textContent.includes('确认并开始归类')");inspect('classification-plan')
click('确认并开始归类');cli('press','Escape');check('归类确认取消不移动文件',manifest(paths['classification'])==before)
click('确认并开始归类');waitfor("[...document.querySelectorAll('button')].some(button=>button.textContent.trim()==='移动 2 个文件'&&!button.disabled)");click('移动 2 个文件');waitfor("document.body.textContent.includes('归类完成')");inspect('classification-result')
click('查看任务报告');waitfor("document.querySelectorAll('.task-report-table tbody tr').length===3")
check('归类报告记录两项移动与一项保持原位',js("(()=>{const rows=[...document.querySelectorAll('.task-report-table tbody tr')];return rows.filter(row=>row.textContent.includes('已移动')).length===2&&rows.filter(row=>row.textContent.includes('保持原位')).length===1})()"));inspect('classification-report');cli('press','Escape')
before_warning=manifest(paths['classification']);proposed_before=manifest(paths['import-empty-target'])
native('choose',fixture='import-empty-target');click('归类另一批素材')
waitfor("!!document.querySelector('.classification-purpose-layout')&&document.querySelector('.classification-journey .path-picker').textContent.includes('import-empty-target')")
click('配置归类规则');click('生成可编辑的建议');click('检查移动计划');waitfor("document.body.textContent.includes('确认并开始归类')")
click('确认并开始归类');waitfor("document.querySelector('.classification-undo-replacement')?.textContent.includes('替换上一条撤销记录')")
check('新归类确认显示实际旧撤销记录',js("document.querySelector('.classification-undo-replacement').textContent.includes("+json.dumps(str(paths['classification']))+")&&document.querySelector('.classification-undo-replacement').textContent.includes('2 个文件')"))
js("document.querySelector('.classification-undo-replacement dd code').textContent+='/中文长路径与上一批拍摄素材'.repeat(16);true");inspect('classification-undo-replacement')
check('长确认内容下取消与移动按钮可达',js("(()=>{const r=document.querySelector('.classification-confirmation-dialog>.modal-actions').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()"))
js("document.querySelector('.classification-confirmation-dialog .modal-actions button').focus();true");cli('press','Shift+Tab');cli('press','End')
waitfor("document.activeElement.matches('.classification-confirmation-body')&&document.activeElement.scrollTop>0");check('中文长路径内容可用键盘滚动',True)
js("document.documentElement.dataset.theme='light';true");inspect('classification-undo-replacement-light');js("document.documentElement.dataset.theme='dark';true")
cli('press','Escape');check('取消替换提示不改变两批素材',manifest(paths['classification'])==before_warning and manifest(paths['import-empty-target'])==proposed_before)
click('查看并撤销');click('检查并撤销');waitfor("document.body.textContent.includes('撤销完成')||document.body.textContent.includes('已撤销')")
check('撤销完整恢复路径内容和修改时间',manifest(paths['classification'])==before)
cli('press','Alt+5');choose('duplicates','button[aria-label$="扫描目录（包含子目录）"]');click('开始扫描');waitfor("document.querySelectorAll('[aria-label^=\"选择清理 /\"]').length===2");inspect('duplicates-results')
click('勾选待清理副本');check('保留带附属文件的副本',js("document.querySelector('[aria-label$=\"/a/COPY.JPG\"]').checked&&!document.querySelector('[aria-label$=\"/b/COPY.JPG\"]').checked"))
click('移入回收站');cli('press','Escape');check('取消重复清理保留两份',(paths['duplicates']/'a/COPY.JPG').exists() and (paths['duplicates']/'b/COPY.JPG').exists())
cli('press','Alt+6');inspect('settings-defaults');cli('fill','[aria-label="规则 1 文件后缀"]','JPG');check('设置显示未保存状态',js("document.querySelector('.settings-save-bar').textContent.includes('未保存')"))
check('设置保存栏在视口内',js("document.querySelector('.settings-save-bar').getBoundingClientRect().bottom<=innerHeight+1"))
click('恢复归类默认值');js("document.querySelectorAll('.settings-sidebar button')[1].click();true")
cli('fill','[aria-label="新增附属文件后缀"]','.cos,COS');click('添加');check('附属后缀去重',js("document.querySelectorAll('[aria-label=\"删除 COS\"]').length===1"));click('保存更改');waitfor("document.body.textContent.includes('附属文件后缀已保存')");inspect('settings-sidecars')

js("[...document.querySelectorAll('.settings-sidebar button')].find(e=>e.textContent.includes('任务报告')).click();true")
waitfor("document.querySelectorAll('.task-report-history>li').length===2")
check('历史保留导入归类两份报告，撤销不重写原报告',js("document.querySelectorAll('.task-report-history>li').length===2"));inspect('task-report-history')
cli('reload');waitfor("!!document.querySelector('.sidebar')");cli('press','Alt+6')
js("[...document.querySelectorAll('.settings-sidebar button')].find(e=>e.textContent.includes('任务报告')).click();true")
waitfor("document.querySelectorAll('.task-report-history>li').length===2")
check('重新加载后仍可读取两份任务报告',js("document.querySelectorAll('.task-report-history>li').length===2"))
# Exercise large lists against actual services; only synthetic fixture files are added.
sample=next(paths['import-source'].rglob('*.JPG')).read_bytes()
for name in ['import-source','classification','reconcile-a','duplicates']:
 for i in range(205):(paths[name]/f'BATCH_{i:04d}.JPG').write_bytes(sample)

cli('press','Alt+3');choose('import-source','[aria-label="选择素材来源 · 只读"]');choose('import-empty-target','[aria-label="选择拍摄批次目录 · 电脑"]');click('开始扫描');waitfor("!!document.querySelector('[aria-label=\"选择文件夹 来源根目录\"]')")
cli('press','Control+f');waitfor('document.activeElement.matches(".file-locator input")')
cli('fill','.file-locator input','BATCH_0204');cli('press','Enter')
waitfor("document.activeElement.dataset.fileId==='BATCH_0204.JPG'")
cli('press','Home');waitfor("!!document.activeElement.dataset.fileId && document.activeElement.dataset.fileId!=='BATCH_0204.JPG'")
cli('press','End');waitfor("!!document.activeElement.dataset.fileId")
check('来源定位和键盘移动不更改选择',js("document.querySelector('.import-selection-summary').innerText.includes('已选 0 个文件')"))
cli('click','[aria-label="选择文件夹 来源根目录"]');click('检查复制计划');waitfor("!!document.querySelector('.import-plan')")
def continuous_plan(name, surface, line, search):
 selector=json.dumps(surface)
 item=json.dumps(line)
 check(name+'按可见范围挂载且不显示分页',js(f"""(()=>{{
  const rows=document.querySelectorAll({item}).length;
  return rows>0 && rows<100 && !document.querySelector('.list-pagination')
 }})()"""))
 cli('focus',surface);cli('press','End')
 at_end=f"""(()=>{{
  const el=document.querySelector({selector}),row=document.activeElement?.closest('[data-list-index]');
  if(!row || !el.contains(row))return false;
  const r=row.getBoundingClientRect(), bounds=el.getBoundingClientRect();
  return +row.dataset.listIndex===+el.dataset.listCount-1 && r.top>=bounds.top-1 && r.bottom<=bounds.bottom+1
 }})()"""
 waitfor(at_end)
 check(name+'可直接到达末行且未被固定操作栏遮挡',js(at_end))
 cli('press','Home')
 waitfor(f"document.querySelector({selector}).scrollTop===0")
 check(name+'从末行返回首行并恢复焦点',js(f"document.querySelector({selector}).contains(document.activeElement)"))
 cli('fill',search,'BATCH_0204.JPG')
 waitfor(f"document.querySelectorAll({item}).length===1")
 check(name+'可定位原先未挂载的文件',js(f"document.querySelector({item}).innerText.includes('BATCH_0204.JPG')"))
 cli('click',line+' summary')
 check(name+'可展开核对完整映射',js("document.querySelector('.transfer-detail').innerText.includes('BATCH_0204.JPG')"))

continuous_plan('复制计划','.import-plan__sheet','.import-plan-entry','[aria-label="搜索复制计划明细"]')
check('大复制计划搜索保留完整统计',js("document.querySelector('.import-plan__summary').textContent.includes('209')"))
inspect('import-large-plan')
click('最终确认');waitfor("!!document.querySelector('[role=dialog]')");check('复制确认仍覆盖205个新文件',js("document.querySelector('[role=dialog]').textContent.includes('复制 205 个文件')"));cli('press','Escape')

cli('press','Alt+4');native('choose',fixture='classification')
js("(()=>{const b=document.querySelector('[aria-label=\"更换素材目录\"]')||[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='选择素材目录');b.click();return true})()")
waitfor("!!document.querySelector('.purpose-file-grid')")
cli('press','Control+f');waitfor('document.activeElement.matches(".file-locator input")')
cli('fill','.file-locator input','BATCH_0102.JPG');cli('press','Enter')
waitfor("document.activeElement.ariaLabel==='预览 BATCH_0102.JPG'")
cli('press','Space')
check('归类空格勾选当前素材',js('document.querySelectorAll(".purpose-file-card input:checked").length===1'))
cli('press','F9')
waitfor('document.querySelector(".classification-purpose-layout").dataset.folders==="false"')
cli('press','F9')
waitfor('document.querySelector(".classification-purpose-layout").dataset.folders==="true"')
if vim_confirm:cli('click','[aria-label="单图视图"]')
else:cli('press','e')
waitfor('document.querySelector(".filmstrip .is-active")?.title==="BATCH_0102.JPG"')
check('归类使用带胶片条的单图且无回收入口',js('!!document.querySelector(".browser-single-view") && !document.querySelector("[aria-label=移入回收站]")'))
if vim_confirm:cli('click','[aria-label="网格视图"]')
else:cli('press','g')
waitfor('document.activeElement.ariaLabel==="预览 BATCH_0102.JPG"')
check('归类回到原照片并保留勾选',js('document.activeElement.closest(".purpose-file-card").querySelector("input").checked'))
cli('press','Space')
cli('press','Tab');cli('press','End')
def last_checkbox():
 return js('''(()=>{
   const element=document.activeElement,row=element.closest('[data-list-index]'),list=element.closest('.purpose-file-grid');
   return element.matches('input[type=checkbox]') && !!list && +row.dataset.listIndex===+list.dataset.listCount-1 &&
     element.getBoundingClientRect().bottom<=list.getBoundingClientRect().bottom+1;
 })()''')
check('归类复选框跳转至末行后保持焦点可见',last_checkbox())
check('归类定位不勾选文件',js("!document.querySelector('.purpose-file-card input:checked')"))
click('配置归类规则');click('生成可编辑的建议');click('检查移动计划');waitfor("document.body.textContent.includes('确认并开始归类')")
continuous_plan('移动计划','.plan-tree','.plan-transfer','[aria-label="搜索归类移动明细"]')
check('筛选后的归类计划仍保留完整文件数',js("document.querySelector('.move-scope header').innerText.includes('207')"))
inspect('classification-large-plan')
cli('click','.move-line-preview')
waitfor('!!document.querySelector(".file-preview-dialog .preview-destination")')
check('在移动计划核对原片和拟用目标',js('''(()=>{
 const d=document.querySelector('.file-preview-dialog');
 return d.querySelector('.file-preview__position').textContent==='1 / 1' &&
  d.querySelector('.file-preview__identity strong').textContent==='BATCH_0204.JPG' &&
  d.querySelector('.preview-destination').title.endsWith('/JPG/BATCH_0204.JPG');
})()'''))
cli('press','Escape')
waitfor('document.activeElement.matches(".move-line-preview")')
click('确认并开始归类')
waitfor('!!document.querySelector("[data-confirmation-confirm]:enabled")')
check('移动计划搜索和预览不缩小授权',js('document.querySelector("[data-confirmation-confirm]").textContent.includes("207 个文件")'))
cli('press','Escape')

cli('press','Alt+1');waitfor("!document.querySelector('.extension-chips[aria-busy=true]')")
waitfor("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='开始对账'&&!b.disabled)")
click('开始对账');waitfor("!!document.querySelector('.reconcile-results')")
js("[...document.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith('清理 A 侧')&&!b.disabled).click();true")
check('对账清理确认每页最多100条且初始焦点在取消',js("document.querySelectorAll('.deletion-file-list li').length===100&&document.activeElement.textContent.trim()==='取消'"));inspect('reconcile-large-confirmation')
cli('click','[aria-label="对账清理明细下一页"]');check('对账清理确认第二页可达',js("document.querySelectorAll('.deletion-file-list li').length===100"))
before_cleanup=manifest(paths['reconcile-a']);native('hold-reads',fixture='reconcile-a');click('移入回收站')
waitfor("!!document.querySelector('.cleanup-status')&&document.querySelector('.cleanup-status').textContent.includes('核对文件')");inspect('reconcile-cleanup-progress')
check('对账停止按钮保持在窗口内',js("(()=>{const r=document.querySelector('.cleanup-status button').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()"))
click('停止清理');waitfor("[...document.querySelectorAll('button')].some(b=>b.textContent==='正在停止清理…'&&b.disabled)");inspect('reconcile-cleanup-stopping')
check('停止等待期间保留清理确认层',js("!!document.querySelector('[role=dialog]')"));native('release-reads');waitfor("!document.querySelector('[role=dialog]')&&document.body.textContent.includes('清理已停止')")
check('真实对账清理在写入前停止并返回结果',manifest(paths['reconcile-a'])==before_cleanup)

cli('press','Alt+5');click('开始扫描');waitfor("!!document.querySelector('.duplicate-pagination')")
click('勾选待清理副本');click('移入回收站')
check('大重复清理确认只挂载100条',js("document.querySelectorAll('.duplicate-trash-dialog__list section>div').length===100"));inspect('duplicates-large-confirmation')
cli('click','[aria-label="重复清理明细下一页"]');check('重复清理确认第二页可达',js("document.querySelectorAll('.duplicate-trash-dialog__list section>div').length===100"))
js("document.documentElement.dataset.theme='light';true");inspect('duplicates-large-confirmation-light');js("document.documentElement.dataset.theme='dark';true")
before_cleanup=manifest(paths['duplicates']);native('hold-reads',fixture='duplicates');click('确认移入回收站')
waitfor("!!document.querySelector('.cleanup-status')&&document.querySelector('.cleanup-status').textContent.includes('核对文件')");inspect('duplicates-cleanup-progress')
check('重复清理停止按钮保持在窗口内',js("(()=>{const r=document.querySelector('.cleanup-status button').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()"))
click('停止清理');waitfor("[...document.querySelectorAll('button')].some(b=>b.textContent==='正在停止清理…'&&b.disabled)");native('release-reads')
waitfor("!document.querySelector('[role=dialog]')&&document.body.textContent.includes('清理已停止')")
check('真实重复清理停止保留全部副本',manifest(paths['duplicates'])==before_cleanup)


# Stopped cleanups remain inspectable after leaving their workspaces.
cli('press','Alt+6');js("[...document.querySelectorAll('.settings-sidebar button')].find(e=>e.textContent.includes('任务报告')).click();true");waitfor("document.querySelectorAll('.task-report-history>li').length===4")
check('清理历史保留对账和重复清理报告',js("document.querySelector('.task-report-history').textContent.includes('对账清理')&&document.querySelector('.task-report-history').textContent.includes('重复清理')"))
js("[...document.querySelectorAll('.task-report-history>li')].find(e=>e.textContent.includes('重复清理')).querySelector('button').click();true")
waitfor("!!document.querySelector('.task-report-dialog')")
check('清理报告显示方式与未处理文件',js("document.querySelector('.task-report-facts').textContent.includes('系统回收站')&&document.querySelector('.task-report-table tbody').textContent.includes('未开始')"));inspect('cleanup-task-report')
exported=Path(native('report-export').decode());click('导出报告（JSON）');waitfor("document.body.textContent.includes('报告已导出')")
check('清理报告完整导出且无虚构回收站目标',all('target' not in f for f in json.loads(exported.read_text())['files']));cli('press','Escape')

# Crash the actual renderer while a validated import is held in main-process I/O.
source_before=manifest(paths['task-source']);target_before=manifest(paths['task-target'])
js("""(async()=>{const scanId=crypto.randomUUID();await new Promise((resolve,reject)=>{const off=photography.onImportScanEvent(e=>{if(e.scanId!==scanId)return;if(e.type==='complete'){off();resolve()}if(e.type==='failed'){off();reject(new Error(e.issue.message))}});photography.startImportScan({scanId,sourceRoot:%s,destinationRoot:%s,includeHidden:false}).catch(reject)});window.crashPlan=await photography.createImportPlan({scanId,destinationRoot:%s,selectedFileIds:['0.JPG','1.JPG']});return true})()"""%(json.dumps(str(paths['task-source'])),json.dumps(str(paths['task-target'])),json.dumps(str(paths['task-target']))))
native('hold-reads',fixture='task-source')
js("photography.executeImport(window.crashPlan.id).catch(()=>undefined);true")
waitfor("(async()=>!!(await photography.getFileTask())?.running)()")
previous_pid=json.loads(native('renderer-state'))['process']
native('crash-renderer')
for _ in range(120):
 state=json.loads(native('renderer-state'))
 if not state['crashed'] and not state['loading'] and state['process']>0 and state['process']!=previous_pid:break
 time.sleep(.1)
check('异常退出后未手动刷新也能恢复渲染进程',not state['crashed'] and state['process']>0 and state['process']!=previous_pid)
waitfor("document.body?.textContent.includes('素材导入仍在执行')")
check('接回显示原计划的只读来源与批次目录',js("document.querySelector('.recovery-facts').innerText.includes('task-source')&&document.querySelector('.recovery-facts').innerText.includes('task-target')"))
check('真实渲染器崩溃后接回原任务并锁定工作区',js("!document.querySelector('.sidebar')&&[...document.querySelectorAll('button')].some(e=>e.textContent==='停止任务')"));inspect('active-import-reattached')
click('停止任务');check('接回任务的停止保持等待界面',js("document.body.textContent.includes('正在安全停止')"))
native('release-reads');waitfor("document.body.textContent.includes('素材导入已结束')")
check('崩溃后安全停止保持来源与目标不变',manifest(paths['task-source'])==source_before and manifest(paths['task-target'])==target_before)
click('重新检查本地状态');waitfor("!!document.querySelector('.sidebar')")
check('接回任务结束后通过恢复检查才返回工作区',js("document.querySelector('.sidebar')!==null"))

# Seed a valid interrupted classification using a real plan and synthetic files only.
media_before=manifest(paths['task-classification'])
plan=js("(async()=>await photography.createClassificationPlan({root:%s,rules:[{id:'jpg',folderName:'JPG',extensions:['JPG']}],sidecarExtensions:['XMP']}))()"%json.dumps(str(paths['task-classification'])))
for directory in plan['foldersToCreate']:Path(directory).mkdir(parents=True,exist_ok=True)
for move in plan['moves']:Path(move['source']).rename(move['target'])
record={'version':1,'operation':'classify','root':plan['root'],'planId':plan['id'],'createdAt':plan['createdAt'],'updatedAt':plan['createdAt'],'moves':plan['moves'],'completedMoveIds':[m['id'] for m in plan['moves']],'currentMoveId':None,'createdFolders':plan['foldersToCreate'],'removedSourceFolders':[],'phase':'moving'}
(root/'userdata'/'classification-recovery.json').write_text(json.dumps(record))
cli('reload');waitfor("document.body.textContent.includes('检测到未完成的文件移动')")
native('hold-reads',fixture='task-classification');click('检查并回滚')
waitfor("document.body.textContent.includes('检查恢复文件')");inspect('classification-recovery-progress')
check('原生恢复进度显示当前路径并锁定重复操作',js("document.querySelector('.preparation-status').textContent.includes('task-classification')&&[...document.querySelectorAll('.recovery-actions button')].every(e=>e.disabled)"))
native('release-reads');waitfor("!!document.querySelector('.sidebar')")
check('真实恢复保留素材字节和修改时间',manifest(paths['task-classification'])==media_before)


# Freeze real hashing streams after one chunk to inspect byte progress and cancellation.
cli('press','Alt+5');choose('byte-scan','button[aria-label$="扫描目录（包含子目录）"]')
waitfor("[...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='开始扫描'&&!e.disabled)")
byte_before=manifest(paths['byte-scan']);native('hold-bytes');click('开始扫描')
waitfor("!!document.querySelector('.duplicates-pending__bytes')&&document.querySelector('.duplicates-pending__progress code')?.textContent.includes('byte-scan')")
check('真实完整哈希在首个文件完成前显示字节进度',js("(()=>{const bar=document.querySelector('[aria-label=\"当前扫描阶段进度\"]');return document.querySelector('.duplicates-pending__progress strong').textContent.includes('0 / 3')&&Number(bar.getAttribute('aria-valuenow'))>0&&Number(bar.getAttribute('aria-valuenow'))<Number(bar.getAttribute('aria-valuemax'))})()"))
inspect('duplicates-byte-progress');js("document.documentElement.dataset.theme='light';true");inspect('duplicates-byte-progress-light');js("document.documentElement.dataset.theme='dark';true")
click('停止扫描');waitfor("document.body.textContent.includes('扫描已停止')");native('release-bytes')
check('查重字节进度中停止保留全部素材且不发布半份结果',manifest(paths['byte-scan'])==byte_before and js("!document.querySelector('.duplicates-results')"))

# Corrupt only this fixture's generated cache; originals and external link targets stay unchanged.
cache_source=paths['photos']/'IMG_0000.JPG';cache_before=(hashlib.sha256(cache_source.read_bytes()).hexdigest(),cache_source.stat().st_mtime_ns)
thumbnail_request="photography.getThumbnail(%s,2048).then(r=>!!r.dataUrl)"%json.dumps(str(cache_source))
check('真实主进程生成独立缓存档位',js(thumbnail_request))
cache_image=root/'userdata'/'thumbnail-cache'/f'{hashlib.md5(str(cache_source).encode()).hexdigest()}_2048.jpg'
cache_outside=root/'cache-link-target.jpg';cache_bytes=cache_image.read_bytes();cache_outside.write_bytes(cache_bytes)
cache_image.unlink();cache_image.symlink_to(cache_outside)
check('真实缓存读取拒绝链接并重建自身条目',js(thumbnail_request) and not cache_image.is_symlink() and cache_outside.read_bytes()==cache_bytes)
cache_image.unlink();os.mkfifo(cache_image)
check('真实缓存FIFO不阻塞预览重建与用量刷新',js(thumbnail_request) and cache_image.is_file() and js('photography.getThumbnailCacheSummary().then(r=>r.files>0)'))
check('缓存异常恢复保持原片字节和修改时间',cache_before==(hashlib.sha256(cache_source.read_bytes()).hexdigest(),cache_source.stat().st_mtime_ns))

cli('close')

print(f'{len(checks)} checks passed; evidence: {output}',flush=True)
