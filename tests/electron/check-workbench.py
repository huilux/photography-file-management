"""Opt-in native regression; requires agent-browser and workbench-harness.cjs.
Only navigates, changes view preferences, and reads the synthetic fixture.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.parse
import urllib.request

output = Path(sys.argv[1] if len(sys.argv) > 1 else '/tmp/photography-workbench-results')
output.mkdir(parents=True, exist_ok=True)
session = f'workbench-qa-{os.getpid()}'
port = os.environ.get('PHOTO_QA_CDP_PORT', '9229')
http_port = os.environ.get('PHOTO_QA_HTTP_PORT', '9230')
records = []

def cli(*args):
    p = subprocess.run(['agent-browser', '--session', session, '--cdp', port, *args], capture_output=True, text=True, timeout=30)
    if p.returncode: raise RuntimeError(p.stderr or p.stdout)
    return p.stdout

def js(code): return json.loads(cli('eval', code))

def native(route, **params):
    return urllib.request.urlopen(f'http://127.0.0.1:{http_port}/{route}?' + urllib.parse.urlencode(params), timeout=15).read()

def check(name, value):
    records.append({'check': name, 'passed': bool(value)})
    (output / 'checks.json').write_text(json.dumps(records, ensure_ascii=False, indent=2) + '\n')
    assert value, name
    print(name, 'passed', flush=True)

def top():
    # A resize of the panel also resizes the virtual rows in the next layout pass.
    # Wait for geometry to settle independently of the expected photo.
    state = js("""(async()=>{
        const grid = document.querySelector('.media-grid');
        let previous, stable = 0;
        for (let frame = 0; frame < 60; frame++) {
            await new Promise(requestAnimationFrame);
            const row = [...grid.querySelectorAll('.media-grid__row')].reverse()
                .find(e => parseFloat(e.style.top) <= grid.scrollTop);
            if (!row) { stable = 0; continue; }
            const current = {
                width: grid.clientWidth, scrollTop: grid.scrollTop, height: row.clientHeight,
                density: document.querySelector('.thumbnail-size input').value,
                top: [...row.querySelectorAll('.media-card strong')].map(e => e.textContent)
            };
            const key = JSON.stringify(current);
            stable = key === previous ? stable + 1 : 0;
            if (stable >= 3) return current;
            previous = key;
        }
        throw new Error('Grid layout did not settle: ' + previous);
    })()""")
    measurements.append({'workspace': '网格重排', **state})
    return state['top']

def density(value):
    js(f"""(()=>{{const e=document.querySelector('input[type=range]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'{value}');e.dispatchEvent(new Event('input',{{bubbles:true}}));e.dispatchEvent(new Event('change',{{bubbles:true}}));return true}})()""")

def waitfor(code):
    for _ in range(50):
        if js(code): return
        time.sleep(.1)
    raise AssertionError('Timed out: ' + code)

def click_text(text):
    js(f"""(()=>{{const e=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==={json.dumps(text)});if(!e||e.disabled)throw new Error('Button unavailable');e.click();return true}})()""")

measurements = []
audits = []
extension = '[aria-label="目录 A 参与 JPG"]'
try:
    for theme in ['dark', 'light']:
        if js('document.documentElement.dataset.theme') != theme: cli('click', '[aria-label="切换主题"]')
        for index, name in enumerate(['目录对账', '素材浏览', '素材导入', '导入归类', '重复文件扫描', '设置'], 1):
            cli('press', f'Alt+{index}')
            check(f'{name} 快捷键', js('document.querySelector("h1").textContent') == name)
            if index == 1:
                native('choose', fixture='photos'); cli('click', '.reconcile-side--a .path-picker button')
                waitfor('document.querySelector(\'[aria-label="目录 A 参与 JPG"] small\')?.textContent==="600"')
                check(f'{theme} 三位数后缀计数默认选中', js(f'document.querySelector({json.dumps(extension)}).getAttribute("aria-pressed")==="true"'))
            for width, height in [(1440, 900), (1280, 800)]:
                native('size', width=width, height=height)
                r = js("""(()=>{const g=document.querySelector('.media-grid');return {overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth+1,navVisible:[...document.querySelectorAll('.nav-item,.theme-toggle')].every(e=>e.getBoundingClientRect().bottom<=innerHeight+1),gridHeight:g?.clientHeight,mounted:g?.querySelectorAll('.media-card').length}})()""")
                check(f'{name} {theme} {width}×{height}', not r['overflow'] and r['navVisible'])
                if index == 2: check('网格保持视口虚拟化', r['gridHeight'] < height and r['mounted'] < 60)
                measurements.append({'workspace': name, 'theme': theme, 'width': width, 'height': height, **r})
                if index == 1: (output / f'extensions-{theme}-{width}.png').write_bytes(native('capture', width=width, height=height))
            audit = json.loads(cli('a11y', '--json'))['data']
            audits.append({'workspace': name, 'theme': theme, **audit})
            (output / 'accessibility.json').write_text(json.dumps(audits, ensure_ascii=False, indent=2) + '\n')
            check(f'{name} {theme} axe 明确违规为零', audit['counts']['violations'] == 0)
            if index == 1:
                cli('click', extension)
                check(f'{theme} 后缀取消选择保留计数', js(f'document.querySelector({json.dumps(extension)}).getAttribute("aria-pressed")==="false" && document.querySelector({json.dumps(extension + " small")}).textContent==="600"'))
                audit = json.loads(cli('a11y', '--json'))['data']
                audits.append({'workspace': name, 'theme': theme, 'selection': 'unselected', **audit})
                (output / 'accessibility.json').write_text(json.dumps(audits, ensure_ascii=False, indent=2) + '\n')
                check(f'后缀未选中 {theme} axe 明确违规为零', audit['counts']['violations'] == 0)
                cli('press', 'Space')
                check(f'{theme} 后缀空格键恢复选择与焦点', js(f'document.activeElement===document.querySelector({json.dumps(extension)}) && document.activeElement.getAttribute("aria-pressed")==="true"'))
    cli('press', 'Alt+2')
    for factor in [1.25, 1.5]:
        native('zoom', factor=factor); time.sleep(.2)
        r = js("""(()=>{const g=document.querySelector('.media-grid'),f=document.querySelector('.browser-statusbar').getBoundingClientRect();return {width:innerWidth,height:innerHeight,gridHeight:g.clientHeight,mounted:g.querySelectorAll('.media-card').length,footerVisible:f.bottom<=innerHeight+1,navVisible:[...document.querySelectorAll('.nav-item,.theme-toggle')].every(e=>e.getBoundingClientRect().bottom<=innerHeight+1),overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth+1}})()""")
        check(f'{factor*100}% 保留桌面布局、底栏及虚拟化', r['gridHeight'] < r['height'] and r['mounted'] < 60 and r['footerVisible'] and r['navVisible'] and not r['overflow'])
        measurements.append({'zoom': factor, **r})
        (output / f'zoom-{round(factor*100)}.png').write_bytes(native('capture'))
        cli('press', 'e')
        waitfor('!!document.querySelector(".browser-single-view .single-file-preview__bar")')
        check(f'{factor*100}% 单图工具栏不遮挡照片', js("""(()=>{
          const bar=document.querySelector('.browser-single-view .single-file-preview__bar');
          const paper=document.querySelector('.browser-single-view .compare-preview__panel');
          return bar.scrollWidth<=bar.clientWidth+1 && bar.getBoundingClientRect().bottom<=paper.getBoundingClientRect().top+1;
        })()"""))
        cli('press', 'g')
        waitfor('!!document.querySelector(".media-card:focus")')
    native('zoom', factor=1); native('size', width=1440, height=900)
    cli('press', 'End')
    waitfor('document.activeElement.dataset.gridIndex==="599"')
    for expected in [598, 597]:
        cli('press', 'F9')
        time.sleep(.25)
        cli('press', 'ArrowLeft')
        check('切换两侧面板后保持末行选片焦点', js('Number(document.activeElement.dataset.gridIndex)') == expected)
    cli('press', 'e')
    waitfor('document.activeElement.classList.contains("browser-single-view")')
    cli('press', 'Control+a')
    waitfor('document.activeElement.dataset.gridIndex==="597"')
    cli('press', 'Escape')
    check('单图全选后能退出多选并保留焦点', js('document.activeElement.dataset.gridIndex==="597" && !document.querySelector(".browser-batch-check")'))
    cli('press', 'Home')
    waitfor('document.activeElement.dataset.gridIndex==="0"')
    cli('focus', '.thumbnail-size input')
    js("document.querySelector('.media-grid').scrollTop=5000;true")
    waitfor('!document.querySelector("[data-grid-index=\\"0\\"]")')
    anchor = top()[0]
    for index, (width, height, value) in enumerate([(1280,800,260),(1440,900,132),(1280,800,220),(1440,900,184)] * 3, 1):
        cli('click', '.browser-toolbar [aria-label$="检查器"]'); native('size', width=width, height=height); density(value)
        check(f'连续重排 {index} 保留顶部照片', anchor in top())
        check('连续重排保持虚拟化', js("document.querySelectorAll('.media-card').length") < 100)
    js("document.querySelector('.media-grid').scrollTop+=1800;true")
    anchor = top()[0]; density(260)
    check('继续滚动后跟随新锚点', anchor in top())
    cli('press', 'Alt+3')
    for fixture, label in [('import-source', '素材来源 · 只读'), ('import-destination', '拍摄批次目录 · 电脑')]:
        native('choose', fixture=fixture)
        cli('click', f'.import-path-step [aria-label="选择{label}"]')
        waitfor(f'document.querySelector(\'.import-path-step [aria-label="更换{label}"]\')!==null')
    click_text('开始扫描')
    waitfor('document.querySelector("[aria-label=\\"选择文件夹 来源根目录\\"]")!==null')
    cli('click', '[aria-label="选择文件夹 来源根目录"]'); click_text('检查复制计划')
    waitfor('document.querySelector(".import-plan__actions")!==null')
    check('已有不同目标阻止计划', js("[...document.querySelectorAll('.import-plan__actions button')].some(e=>e.textContent.trim()==='最终确认'&&e.disabled)"))
    for width, height, factor in [(1440,900,1),(1280,800,1),(1280,800,1.25),(1280,800,1.5)]:
        native('size', width=width, height=height); native('zoom', factor=factor); time.sleep(.15)
        r = js("""(()=>{const a=document.querySelector('.import-plan__actions').getBoundingClientRect();return {top:a.top,bottom:a.bottom,height:innerHeight,overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth+1}})()""")
        check(f'导入冲突计划 {width}×{height} {factor*100}% 操作常驻', r['top'] >= 48 and r['bottom'] <= r['height'] + 1 and not r['overflow'])
        measurements.append({'workspace':'导入冲突计划','width':width,'zoom':factor,**r})
    (output / 'import-plan-150.png').write_bytes(native('capture'))
finally:
    native('zoom', factor=1)
    (output / 'layout.json').write_text(json.dumps(measurements, ensure_ascii=False, indent=2) + '\n')
