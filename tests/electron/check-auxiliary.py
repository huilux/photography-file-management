"""Native auxiliary UI checks; accepts viewer/classification/import/settings.

Recovery modes require a fresh harness with the matching PHOTO_QA_RECOVERY value.
Only synthetic fixtures under /tmp/photography-workbench-qa-* are accepted.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.parse
import urllib.request

mode = sys.argv[1] if len(sys.argv) > 1 else 'viewer'
assert mode in ['viewer', 'classification', 'import', 'settings']
output = Path(sys.argv[2] if len(sys.argv) > 2 else f'/tmp/photography-auxiliary-{mode}')
output.mkdir(parents=True, exist_ok=True)
port = os.environ.get('PHOTO_QA_CDP_PORT', '9229')
http_port = os.environ.get('PHOTO_QA_HTTP_PORT', '9230')
session = f'auxiliary-qa-{os.getpid()}'
checks = []

def native(route, **args):
    return urllib.request.urlopen(f'http://127.0.0.1:{http_port}/{route}?' + urllib.parse.urlencode(args), timeout=15).read()
fixture = json.loads(native('fixture'))
root = Path(fixture['root'])
assert root.parent == Path('/tmp') and root.name.startswith('photography-workbench-qa-')

def cli(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--cdp', port, *args], capture_output=True, text=True, timeout=30)
    if result.returncode: raise RuntimeError(result.stderr or result.stdout)
    return result.stdout

def js(code): return json.loads(cli('eval', code))
def check(name, value):
    checks.append({'check': name, 'passed': bool(value)})
    (output / 'checks.json').write_text(json.dumps(checks, ensure_ascii=False, indent=2) + '\n')
    assert value, name
    print(name, 'passed', flush=True)
def waitfor(code):
    for _ in range(100):
        if js(code): return
        time.sleep(.1)
    raise AssertionError('Timed out: ' + code)
def click(name): cli('find', 'role', 'button', 'click', '--name', name, '--exact')
def inspect(name):
    # Recovery has no theme switch; setting the root attribute previews the same theme tokens.
    original = js('document.documentElement.dataset.theme || "dark"')
    for theme in ['dark', 'light']:
        js(f'document.documentElement.dataset.theme={json.dumps(theme)};true')
        for width, height in [(1440, 900), (1280, 800)]:
            native('size', width=width, height=height)
            check(f'{name} {theme} {width} 无横向溢出', js('document.documentElement.scrollWidth<=innerWidth+1'))
        (output / f'{name}-{theme}.png').write_bytes(native('capture', width=1280, height=800))
        audit = json.loads(cli('a11y', '--json'))['data']
        (output / f'{name}-{theme}-a11y.json').write_text(json.dumps(audit, ensure_ascii=False, indent=2) + '\n')
        check(f'{name} {theme} axe 明确违规为零', audit['counts']['violations'] == 0)
    js(f'document.documentElement.dataset.theme={json.dumps(original)};true')

if mode != 'viewer':
    waitfor('!!document.querySelector("h1")')
    check(f'{mode} 恢复门禁隔离普通导航', js('!document.querySelector("nav[aria-label=主要工作区]")'))
    if mode == 'settings':
        inspect('settings-recovery')
        click('重新读取本地状态')
        waitfor('document.body.textContent.includes("本地设置需要处理")')
        check('损坏设置重读保留备份恢复入口', js('[...document.querySelectorAll("button")].some(e=>e.textContent==="备份原设置并恢复默认值")'))
        original = (root / 'userdata/preferences.json').read_bytes()
        click('备份原设置并恢复默认值')
        waitfor('!!document.querySelector(".app-shell")')
        backups = list((root / 'userdata').glob('preferences.backup-*.json'))
        check('恢复默认设置先保留原字节备份', len(backups) == 1 and backups[0].read_bytes() == original)
        check('恢复成功显示备份位置', js('document.body.textContent.includes("原设置备份")'))
    else:
        check(f'{mode} 恢复标题取得初始焦点', js('document.activeElement===document.querySelector("h1")'))
        inspect(f'{mode}-recovery')
        check(f'{mode} 恢复操作在视口内', js('document.querySelector(".recovery-actions").getBoundingClientRect().bottom<=innerHeight+1'))
        click('重新检查并恢复' if mode == 'classification' else '重新检查')
        waitfor('!!document.querySelector(".recovery-actions button:not(:disabled)")')
        check(f'{mode} 重试后路径与放弃说明保留', js('!!document.querySelector(".recovery-paths") && document.querySelector(".recovery-warning").textContent.includes("不会移动或删除")'))
        click('放弃恢复记录')
        waitfor('!!document.querySelector(".app-shell")')
        check(f'{mode} 放弃隔离记录解锁工作区', True)
    sys.exit(0)

waitfor('!!document.querySelector(".app-shell")')
cli('press', 'Alt+2')
waitfor('[...document.querySelectorAll("button")].some(e=>e.textContent==="更换浏览起点")')
native('choose', fixture='mixed-media'); click('更换浏览起点')
waitfor('document.body.textContent.includes("CLIP.MP4")')
js('[...document.querySelectorAll(".media-card")].find(e=>e.textContent.includes("川西秋季外拍")).dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));true')
waitfor('!!document.querySelector(".file-preview-dialog")')
inspect('long-chinese-filename')
check('长中文文件名不挤压关闭和导航', js('(()=>{const d=document.querySelector(".file-preview-dialog");return ["关闭快速预览","上一项","下一项"].every(name=>{const r=d.querySelector("[aria-label=\\\""+name+"\\\"]").getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})})()'))
cli('press', 'Escape')
js('[...document.querySelectorAll(".media-card")].find(e=>e.textContent.includes("CLIP.MP4")).dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));true')
waitfor('!!document.querySelector("[aria-label=播放视频]")'); click('播放视频')
waitfor('!!document.querySelector("video") && document.querySelector("video").readyState>=2')
check('视频实际解码并保留原生控件', js('document.querySelector("video").controls && document.querySelector("video").videoWidth===320'))
inspect('video-playing'); click('返回视频海报')
check('返回海报还原播放按钮焦点', js('document.activeElement.getAttribute("aria-label")==="播放视频"'))
cli('press', 'Escape')
js('[...document.querySelectorAll(".media-card")].find(e=>e.textContent.includes("BROKEN.RW2")).dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));true')
waitfor('document.querySelector("[role=dialog]").textContent.includes("重新生成预览")')
check('RAW 失败明确内嵌预览及重试', js('document.querySelector("[role=dialog]").textContent.includes("内嵌")'))
inspect('raw-error'); cli('press', 'Escape')
js('[...document.querySelectorAll(".media-card")].find(e=>e.textContent.includes("README.TXT")).dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));true')
waitfor('!!document.querySelector(".file-preview__generic")')
click('更多操作')
check('更多操作展开文件操作菜单', js('!!document.querySelector(".file-preview-dialog [aria-label=更多操作][aria-expanded=true]") && !!document.querySelector(".file-preview-dialog [role=menu][aria-label=文件操作] [role=menuitem][aria-label=选择打开应用]")'))
cli('find', 'role', 'menuitem', 'click', '--name', '选择打开应用', '--exact')
waitfor('!!document.querySelector(".application-picker__default:not(:disabled)")')
check('原生应用列表跳过FIFO和超大配置并保留普通配置链接', js('(()=>{const names=[...document.querySelectorAll(".application-picker__item strong")].map(e=>e.textContent);return names.length===3&&names.includes("合成图像查看器")&&names.includes("合成链接查看器")&&!names.includes("超大配置应用")})()'))
check('应用选择隔离底层查看器', js('''(()=>{
    const viewer=document.querySelector('.file-preview-dialog');
    const header=viewer.querySelector('.file-preview__generic-bar');
    const paper=viewer.querySelector('.file-preview__paper');
    const canvas=paper.closest('.compare-preview__canvas');
    const focus=document.activeElement;
    if (!header.inert || !paper.closest('[inert][aria-hidden=true]') || !canvas || !focus.closest('.application-picker')) return false;
    header.querySelector('[aria-label=更多操作]').focus();
    if (document.activeElement!==focus) return false;
    canvas.focus();
    return document.activeElement===focus;
})()'''))
cli('fill', '[aria-label=搜索应用]', '不可能匹配XYZ')
check('应用空结果保留默认应用', js('!!document.querySelector(".application-picker__empty") && !document.querySelector(".application-picker__default").disabled'))
inspect('open-with'); cli('press', 'Escape')
check('应用选择返回更多操作入口焦点且菜单已收起', js('document.activeElement===document.querySelector(".file-preview-dialog [aria-label=更多操作][aria-expanded=false]") && !document.querySelector(".file-preview-dialog [role=menu]")'))
cli('press', 'Escape')
native('choose', fixture='photos'); click('更换浏览起点')
waitfor('document.body.textContent.includes("IMG_0000.JPG")')
click('挑选照片对比')
for count in [2, 3, 4]:
    if count == 2:
        js('[...document.querySelectorAll(".media-card")].slice(0,2).forEach(e=>e.click());true')
    else: js(f'document.querySelectorAll(".media-card")[{count-1}].click();true')
    click('开始对比'); waitfor(f'document.querySelectorAll(".photo-comparison__cell").length==={count}')
    check(f'{count} 图默认把空间留给照片', js('!document.querySelector(".photo-comparison .preview-inspector")'))
    inspect(f'comparison-{count}'); click('显示当前照片元数据')
    check(f'{count} 图只有一个当前检查器', js('document.querySelectorAll(".photo-comparison .preview-inspector").length===1'))
    cli('press', 'Escape')
click('清空对比选择'); click('结束挑选照片'); click('延时素材体检')
waitfor('!!document.querySelector(".audit-setup")')
inspect('timelapse-setup'); click('开始体检')
waitfor('!!document.querySelector(".audit-report")')
check('大量体检结果提供分页', js('[...document.querySelectorAll("button")].find(e=>e.textContent==="下一页结果").disabled===false'))
click('下一页结果')
js('document.querySelector(".timelapse-audit__scroll").scrollTop=10000;true')
check('滚动报告时筛选和分页仍可达', js('(()=>{const r=document.querySelector(".audit-report__toolbar").getBoundingClientRect();return r.top>=document.querySelector(".viewer-dialog__header").getBoundingClientRect().bottom-1 && r.bottom<innerHeight})()'))
inspect('timelapse-report'); cli('press', 'Escape')
