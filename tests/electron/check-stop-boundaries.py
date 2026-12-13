"""Opt-in production-window checks, only on a fresh workbench-harness synthetic fixture.

Set PHOTO_QA_BOUNDARIES=1 in the harness. By default its native close dialog selects
the safe default, Continue. The optional native mode requires a user to dismiss it.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.parse
import urllib.request

output = Path(sys.argv[1] if len(sys.argv) > 1 else '/tmp/photography-stop-boundaries')
output.mkdir(parents=True, exist_ok=True)
session = f'boundary-qa-{os.getpid()}'
port = os.environ.get('PHOTO_QA_CDP_PORT', '9229')
http = os.environ.get('PHOTO_QA_HTTP_PORT', '9230')
checks = []


def native(route, **params):
    url = f'http://127.0.0.1:{http}/{route}?' + urllib.parse.urlencode(params)
    return urllib.request.urlopen(url, timeout=15).read()


def cli(*args):
    result = subprocess.run(['agent-browser', '--session', session, '--cdp', port, *args],
                            text=True, capture_output=True, timeout=30)
    if result.returncode:
        raise RuntimeError(result.stderr or result.stdout)
    return result.stdout


def js(expression):
    return json.loads(cli('eval', expression))


def check(label, value):
    checks.append({'check': label, 'passed': bool(value)})
    (output / 'checks.json').write_text(json.dumps(checks, ensure_ascii=False, indent=2) + '\n')
    assert value, label
    print(label, 'passed', flush=True)


def wait(predicate, description):
    for _ in range(120):
        if predicate():
            return
        time.sleep(.08)
    raise AssertionError('Timed out: ' + description)


def visible(selector):
    return js(f'!!document.querySelector({json.dumps(selector)})')


def ready(selector):
    wait(lambda: visible(selector), selector)


def click(name):
    cli('find', 'role', 'button', 'click', '--name', name, '--exact')


def capture(name):
    (output / f'{name}.png').write_bytes(native('capture', width=1080, height=680))


def manifest(directory):
    return {p.relative_to(directory).as_posix(): (hashlib.sha256(p.read_bytes()).hexdigest(), p.stat().st_mtime_ns)
            for p in directory.rglob('*') if p.is_file()}


def state():
    return json.loads(native('boundary-state'))


def verify_protection(kind, expected):
    wait(lambda: state()['reached'], kind)
    ready('.sidebar .nav-item:disabled')
    check(f'{kind} 操作期间导航锁定', js('[...document.querySelectorAll(".nav-item")].every(b=>b.disabled)'))
    capture(f'{kind}-in-progress')
    for route in ('reload-renderer', 'reload-ignoring-cache'):
        native(route)
        ready('.window-operation-notice')
        check(f'{kind} {route} 保留执行界面', visible(expected) and state()['reached'])
        capture(f'{kind}-{route}')
        click('关闭窗口操作提示')
    native('try-close')
    wait(lambda: 'response' in (state()['closeRequest'] or {}), 'window close dialog (choose Continue)')
    dialog = state()['closeRequest']
    check(f'{kind} 关闭窗口时默认继续', dialog['response'] == dialog['defaultId'] == 0 and
          dialog['buttons'][0] == ('继续导入' if kind == 'copy' else '继续操作'))
    check(f'{kind} 关闭保护后原任务仍在执行', visible(expected) and state()['reached'])


info = json.loads(native('fixture'))
root = Path(info['root'])
assert root.parent == Path('/tmp') and root.name.startswith('photography-workbench-qa-')
assert root.resolve() == root
source, target, batch = (root / name for name in ['task-source', 'task-target', 'task-classification'])
for directory in (source, target, batch):
    assert directory.resolve() == directory and directory.is_dir()
source_before = manifest(source)
batch_before = manifest(batch)
assert set(source_before) == set(batch_before) == {'0.JPG', '1.JPG'} and not any(target.iterdir())
assert not state()['reached']

try:
    native('size', width=1080, height=680)
    ready('.sidebar')
    cli('press', 'Alt+3')
    native('choose', fixture='task-source')
    cli('click', '[aria-label="选择素材来源 · 只读"]')
    native('choose', fixture='task-target')
    cli('click', '[aria-label="选择拍摄批次目录 · 电脑"]')
    click('开始扫描')
    ready('[aria-label="选择文件夹 来源根目录"]')
    cli('click', '[aria-label="选择文件夹 来源根目录"]')
    cli('check', '[aria-label="完整内容校验（SHA-256）"]')
    click('检查复制计划')
    ready('.import-plan')
    click('最终确认')
    native('hold-boundary', kind='copy')
    click('复制 2 个文件')
    verify_protection('copy', '.import-execution')
    check('首个目标已发布，另一个目标仍为隐藏半成品', len(list(target.glob('*.JPG'))) == 1
          and len(list(target.glob('*.partial'))) == 1)
    click('停止导入')
    ready('.import-execution .button--danger:disabled')
    capture('copy-stopping')
    native('release-boundary')
    ready('.import-result--stopped')
    capture('copy-stopped')
    check('结果区分已发布、中途停止及未开始',
          js('document.querySelector(".import-result__counts").textContent.includes("中途停止1未开始0")'))
    copies = manifest(target)
    check('停止后保留首份副本并清除半成品，来源字节及 mtime 不变',
          len(copies) == 1 and all(source_before.get(name) == entry for name, entry in copies.items())
          and manifest(source) == source_before)
    check('没有接受部分结果时不自动转入归类', not js('document.body.innerText.includes("前往导入归类")'))
    click('查看任务报告')
    ready('.task-report-table')
    check('报告显示校验通过的副本和已停止的文件',
          js('document.querySelector(".task-report-table").innerText.includes("SHA-256 通过")'
             '&&document.querySelector(".task-report-table").innerText.includes("已停止")'))
    capture('copy-stop-report')
    cli('press', 'Escape')

    cli('press', 'Alt+4')
    native('choose', fixture='task-classification')
    click('选择素材目录')
    ready('.classification-purpose-layout')
    click('配置归类规则')
    click('生成可编辑的建议')
    click('检查移动计划')
    ready('.plan-transfer')
    click('确认并开始归类')
    ready('[data-confirmation-confirm]:enabled')
    native('hold-boundary', kind='move')
    click('移动 2 个文件')
    verify_protection('move', '.execution-progress')
    check('请求停止前已实际移动一份素材', len(list((batch / 'JPG').glob('*.JPG'))) == 1)
    click('停止并回滚')
    ready('.execution-progress button:disabled')
    capture('move-stopping')
    native('release-boundary')
    ready('.execution-result')
    capture('move-rolled-back')
    check('停止归类后回滚全部路径、字节和 mtime', manifest(batch) == batch_before and not (batch / 'JPG').exists())
    check('回滚没有替换撤销记录或留下待恢复任务',
          not (root / 'userdata/classification-undo.json').exists()
          and not (root / 'userdata/classification-recovery.json').exists()
          and not (root / 'userdata/import-recovery-checkpoint.json').exists())
    check('归类停止不改动已复制目标和只读来源', manifest(target) == copies and manifest(source) == source_before)
    print(f'{len(checks)} checks passed; evidence: {output}', flush=True)
finally:
    try:
        native('release-boundary')
    finally:
        cli('close')
