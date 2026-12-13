"""Native metadata and shared photo-viewer regression; uses workbench-harness.cjs."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.request

output = Path(sys.argv[1] if len(sys.argv) > 1 else '/tmp/photography-viewer-results')
output.mkdir(parents=True, exist_ok=True)
session = f'viewer-qa-{os.getpid()}'
port = os.environ.get('PHOTO_QA_CDP_PORT', '9229')
http_port = os.environ.get('PHOTO_QA_HTTP_PORT', '9230')
checks = []

def cli(*args):
    p = subprocess.run(['agent-browser','--session',session,'--cdp',port,*args], capture_output=True, text=True, timeout=30)
    if p.returncode: raise RuntimeError(p.stderr or p.stdout)
    return p.stdout
def js(code): return json.loads(cli('eval',code))
def native(route, params): return urllib.request.urlopen(f'http://127.0.0.1:{http_port}/{route}?{params}',timeout=15).read()
def check(name,value):
    checks.append({'check':name,'passed':bool(value)})
    (output/'checks.json').write_text(json.dumps(checks,ensure_ascii=False,indent=2)+'\n')
    assert value,name
    print(name,'passed',flush=True)
def click_text(text,scope='document'):
    js(f"(()=>{{const e=[...{scope}.querySelectorAll('button')].find(e=>e.textContent.trim()==={json.dumps(text)});if(!e)throw new Error('Missing control');e.click();return true}})()")
def wait_for_photo():
    ready = '''(()=>{
      const view=document.querySelector('.file-preview-dialog');
      const img=view?.querySelector('.compare-preview__canvas img');
      const name=view?.querySelector('.file-preview__identity strong')?.textContent;
      return Boolean(name && img?.complete && img.naturalWidth && img.alt===name &&
        !view.querySelector('[data-frame-pending],.metadata-pending,.preview-inspector__metadata[aria-busy=true]'));
    })()'''
    deadline=time.monotonic()+10
    while time.monotonic()<deadline:
        if js(ready):return
        time.sleep(.04)
    raise AssertionError('未能呈现同一文件的标题、照片和字段')
def readable(scope):
    return js(f"""(()=>{{const rows=[...document.querySelectorAll('{scope} .metadata-list>div')];return {{count:rows.length,exif:rows.some(e=>e.querySelector('dt').textContent.startsWith('Exif.')),bad:rows.filter(e=>{{const d=e.querySelector('dt'),v=e.querySelector('dd'),r=document.createRange();r.selectNodeContents(d);return d.getBoundingClientRect().bottom>v.getBoundingClientRect().top+1||r.getBoundingClientRect().right>d.getBoundingClientRect().right+1||v.scrollWidth>v.clientWidth+1}}).map(e=>e.textContent)}}}})()""")

cli('press','Alt+2')
for theme in ['dark','light']:
    if js('document.documentElement.dataset.theme') != theme: cli('click','[aria-label="切换主题"]')
    click_text('全部元数据')
    for width,height in [(1440,900),(1280,800),(1080,680)]:
        native('size',f'width={width}&height={height}');time.sleep(.15)
        r=readable('.media-inspector')
        check(f'浏览全部元数据 {theme} {width} 无重叠且完整换行',r['exif'] and not r['bad'])
    before=js("document.querySelectorAll('.media-card').length")
    cli('fill','[aria-label="搜索当前文件元数据"]','Panasonic')
    check('字段搜索只作用于元数据',js("document.querySelectorAll('.metadata-list>div').length===1") and before==js("document.querySelectorAll('.media-card').length"))
    cli('fill','[aria-label="搜索当前文件元数据"]','不存在')
    check('字段无结果提示',js("document.querySelector('.metadata-fields__empty').textContent.includes('没有匹配')"))
    cli('click','[aria-label="清除字段搜索"]')
    check('清除字段搜索恢复焦点',js("document.activeElement.getAttribute('aria-label')==='搜索当前文件元数据'"))
    js("document.querySelector('.media-inspector').scrollTop=10000;true");time.sleep(.15)
    check('浏览长元数据滚动时字段搜索仍可见',js("(()=>{const s=document.querySelector('.metadata-fields__search').getBoundingClientRect(),t=document.querySelector('.media-inspector__metadata-toolbar').getBoundingClientRect();return s.top>=t.bottom-1&&s.bottom<=innerHeight})()"))
    js("document.querySelector('.media-inspector').scrollTop=0;true")
    (output/f'metadata-{theme}.png').write_bytes(native('capture','width=1280&height=800'))
    cli('click','[aria-label="全窗口预览"]')
    if js("document.querySelector('.file-preview-dialog [aria-label=\"显示元数据\"]')!==null"):
        cli('click','.file-preview-dialog [aria-label="显示元数据"]')
    click_text('全部元数据',"document.querySelector('.preview-inspector')")
    for width,height in [(1440,900),(1280,800),(1080,680)]:
        native('size',f'width={width}&height={height}');time.sleep(.15)
        r=readable('.preview-inspector')
        check(f'图片查看全部元数据 {theme} {width} 可读',r['exif'] and not r['bad'])
        cli('click','.file-preview-dialog [aria-label="更多操作"]')
        check(f'图片查看主要操作不被挤压 {theme} {width}',js("""(()=>{
            const d=document.querySelector('.file-preview-dialog');
            return ['关闭快速预览','100%','顺时针旋转 90°','收起元数据','更多操作','复制路径'].every(label=>{
                const e=d.querySelector('[aria-label="'+label+'"]')||[...d.querySelectorAll('button')].find(b=>b.textContent===label);
                if(!e)return false;
                const r=e.getBoundingClientRect();
                return r.width>0&&r.height>0&&r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1;
            });
        })()"""))
        cli('press','Escape')
    cli('find','role','button','click','--name','100%','--exact')
    check('原图查看模式可识别',js("""!!document.querySelector('.compare-preview__media--actual')&&document.querySelector('.single-file-preview__zoom-controls [aria-pressed=true]').textContent==='适应窗口'"""))
    cli('press','=')
    check('放大快捷键可用',js("document.querySelector('.compare-preview__media--actual').style.transform.includes('scale(1.12)')"))
    cli('press','-')
    check('缩小快捷键可用',js("document.querySelector('.compare-preview__media--actual').style.transform.includes('scale(1)')"))
    js('''window.qaInspector=document.querySelector('.preview-inspector');
      window.qaTabs=window.qaInspector.querySelector('.tab-switch');
      window.qaIdentity=document.querySelector('.file-preview__identity strong').textContent;true''')
    cli('click','.file-preview-dialog [aria-label="下一项"]')
    wait_for_photo()
    check('换片后标题已更新，画面和检查器同步',js('''window.qaIdentity!==document.querySelector('.file-preview__identity strong').textContent &&
      window.qaInspector.isConnected && window.qaTabs.isConnected &&
      document.querySelectorAll('.file-preview-dialog [aria-label="收起元数据"]').length===1'''))
    check('换图重置视图',js("""!!document.querySelector('.compare-preview__media--fit')&&document.querySelector('.single-file-preview__zoom-controls [aria-pressed=false]').textContent==='100%'"""))
    check('换图保留头部导航焦点',js("document.activeElement.getAttribute('aria-label')==='下一项'"))
    check('换图保留全部元数据模式',js("document.querySelector('.preview-inspector [aria-label=\"全部元数据\"]').getAttribute('aria-pressed')==='true'"))
    cli('click','.file-preview-dialog [aria-label="显示胶片栏"]')
    check('胶片栏虚拟化',0<js("document.querySelectorAll('.filmstrip button').length")<100)
    check('胶片栏只在自身范围内滚动，不挤出预览工具栏',js("""(()=>{
        const strip=document.querySelector('.filmstrip');
        return strip.scrollWidth>strip.clientWidth&&strip.getBoundingClientRect().right<=innerWidth+1&&
            document.querySelector('.file-preview-dialog [aria-label="关闭快速预览"]').getBoundingClientRect().right<=innerWidth+1;
    })()"""))
    (output/f'viewer-{theme}.png').write_bytes(native('capture','width=1280&height=800'))
    audit=json.loads(cli('a11y','--json'))['data'];(output/f'a11y-viewer-{theme}.json').write_text(json.dumps(audit,ensure_ascii=False,indent=2)+'\n')
    check(f'图片查看 {theme} axe明确违规为零',audit['counts']['violations']==0)
    cli('press','Escape')
    check('关闭预览恢复浏览工作区',js("!document.querySelector('.file-preview-dialog')&&!document.querySelector('.media-grid').inert"))
