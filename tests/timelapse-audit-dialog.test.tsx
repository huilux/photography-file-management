/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { TimelapseAuditDialog } from '../src/renderer/components/TimelapseAuditDialog';
import type { FileDescriptor, PhotographyApi, TimelapseAuditProgress, TimelapseAuditReport } from '../src/shared/contracts';
let root:Root,listener:(p:TimelapseAuditProgress)=>void;
const unsubscribe=vi.fn();
const file:FileDescriptor={path:'/photos/PANA450/P1009999.JPG',name:'P1009999.JPG',stem:'P1009999',extension:'JPG',kind:'image',size:10,mtimeMs:1,ctimeMs:2,identity:{dev:1,ino:1,size:10,mtimeMs:1}};
const report:TimelapseAuditReport={id:'id',folders:['/photos/PANA450'],files:[file],frames:1,captureTimes:1,exposureFrames:1,metadataFailures:0,expectedIntervalSeconds:2,intervalSource:'manual',duplicatesChecked:false,duplicateCandidates:0,issues:[{code:'number-gap',severity:'warning',message:'疑似缺少一帧',paths:[file.path]}],issueCounts:{'number-gap':1},omittedIssues:0,completedAt:'2026-10-16T00:00:00Z'};
async function click(label:string){await act(async()=>{const b=[...document.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')??b.textContent)===label);expect(b).toBeTruthy();b!.focus();b!.click();});}
async function fill(label:string,value:string){const input=document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));});}
beforeEach(async()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});unsubscribe.mockClear();
  window.photography={onTimelapseAuditProgress:vi.fn().mockImplementation(cb=>{listener=cb;return unsubscribe;}),auditTimelapse:vi.fn().mockResolvedValue(report),cancelTimelapseAudit:vi.fn().mockResolvedValue(undefined),chooseDirectory:vi.fn().mockResolvedValue({path:'/photos/PANA451',name:'PANA451'}),showInFolder:vi.fn().mockResolvedValue(undefined),getThumbnail:vi.fn().mockResolvedValue({dataUrl:null,source:'unavailable'}),getMetadata:vi.fn().mockImplementation(async path=>({path,summary:[],fields:[],source:'filesystem'}))}as unknown as PhotographyApi;
  root=createRoot(document.body.appendChild(document.createElement('div')));await act(async()=>root.render(<TimelapseAuditDialog initialDirectory="/photos/PANA450" onClose={vi.fn()}/>));
});
afterEach(async()=>{await act(async()=>root.unmount());document.body.replaceChildren();});
test('ordered folders, manual interval and optional content check produce a read-only report',async()=>{
  await click('选择文件夹');await click('上移文件夹 2');await fill('预期拍摄间隔（秒）','2');
  await act(async()=>document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());await click('开始体检');
  expect(window.photography.auditTimelapse).toHaveBeenCalledWith({id:expect.any(String),folders:['/photos/PANA451','/photos/PANA450'],expectedIntervalSeconds:2,checkDuplicates:true});expect(document.body.textContent).toContain('体检报告');expect(document.body.textContent).toContain('未检测画面亮度');
  await click('定位文件');expect(window.photography.showInFolder).toHaveBeenCalledWith(file.path);
  await click('移除文件夹 2');expect(document.querySelector('[aria-label="延时体检报告"]')).toBeNull();
});
test('pasted paths are normalized; duplicate paths and invalid intervals cannot start',async()=>{
  await fill('延时素材文件夹路径','/photos/PANA450/');await click('加入路径');expect(document.body.textContent).toContain('已经加入');expect(document.querySelectorAll('.audit-folders li')).toHaveLength(1);
  await fill('预期拍摄间隔（秒）','0');const start=[...document.querySelectorAll('button')].find(b=>b.textContent==='开始体检')!;expect(start.disabled).toBe(true);expect(window.photography.auditTimelapse).not.toHaveBeenCalled();
});
test('progress ignores other jobs, stop discards a late successful result and permits retry',async()=>{
  let finish!:(result:TimelapseAuditReport)=>void;vi.mocked(window.photography.auditTimelapse).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));await click('开始体检');const request=vi.mocked(window.photography.auditTimelapse).mock.calls[0][0];
  await act(async()=>listener({id:'other',phase:'hash',completed:99,total:100}));expect(document.body.textContent).not.toContain('99 / 100');
  await act(async()=>listener({id:request.id,phase:'metadata',completed:1,total:2}));expect(document.body.textContent).toContain('1 / 2');
  await click('停止体检');expect(window.photography.cancelTimelapseAudit).toHaveBeenCalledWith(request.id);await act(async()=>finish(report));expect(document.querySelector('[aria-label="延时体检报告"]')).toBeNull();expect(document.body.textContent).toContain('已停止');
  await click('开始体检');expect(document.querySelector('[aria-label="延时体检报告"]')).not.toBeNull();
});
test('unmount cancels the active job, unsubscribes, and ignores late progress/results',async()=>{
  let finish!:(result:TimelapseAuditReport)=>void;vi.mocked(window.photography.auditTimelapse).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));await click('开始体检');const id=vi.mocked(window.photography.auditTimelapse).mock.calls[0][0].id;
  await act(async()=>root.unmount());expect(window.photography.cancelTimelapseAudit).toHaveBeenCalledWith(id);expect(unsubscribe).toHaveBeenCalledOnce();await act(async()=>finish(report));
  root=createRoot(document.body.appendChild(document.createElement('div')));
});
test('stop failure displays the reason and allows stop again',async()=>{
  let finish!:(result:TimelapseAuditReport)=>void;vi.mocked(window.photography.auditTimelapse).mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));vi.mocked(window.photography.cancelTimelapseAudit).mockRejectedValueOnce(new Error('bridge disconnected'));await click('开始体检');await click('停止体检');expect(document.body.textContent).toContain('停止失败');await click('停止体检');expect(window.photography.cancelTimelapseAudit).toHaveBeenCalledTimes(2);await act(async()=>finish(report));
});
test('large reports mount only 100 findings and filter/page changes reset correctly',async()=>{
  vi.mocked(window.photography.auditTimelapse).mockResolvedValueOnce({...report,issues:Array.from({length:250},()=>report.issues[0]),issueCounts:{'number-gap':250}});await click('开始体检');expect(document.querySelectorAll('.audit-findings > li')).toHaveLength(100);await click('下一页结果');expect(document.body.textContent).toContain('第 2/3 页');await click('下一页结果');expect(document.querySelectorAll('.audit-findings > li')).toHaveLength(50);await click('疑似缺帧 250');expect(document.body.textContent).toContain('第 1/3 页');
});
test('opening a finding in shared preview keeps audit open when Escape closes the child',async()=>{
  await click('开始体检');await click('预览相关照片');expect(document.querySelector('.file-preview-dialog')).not.toBeNull();await act(async()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',cancelable:true})));expect(document.querySelector('.file-preview-dialog')).toBeNull();expect(document.querySelector('[aria-label="延时体检报告"]')).not.toBeNull();
});

test('normal cancellation reports a readable status without IPC implementation details', async () => {
  let fail!: (error: Error) => void;
  vi.mocked(window.photography.auditTimelapse).mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  await click('开始体检'); await click('停止体检');
  await act(async () => fail(new Error("Error invoking remote method 'timelapse:audit': Error: 延时素材体检已停止")));
  expect(document.querySelector('[role="alert"]')).toBeNull(); expect(document.body.textContent).toContain('已停止，可调整范围后重试');
  expect(document.body.textContent).not.toContain('timelapse:audit');
});

test('rapid start events cannot orphan a background audit by starting a second job', async () => {
  let finish!: (result: TimelapseAuditReport) => void;
  vi.mocked(window.photography.auditTimelapse).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const start = [...document.querySelectorAll('button')].find(button => button.textContent === '开始体检')!;
  await act(async () => { start.click(); start.click(); });
  expect(window.photography.auditTimelapse).toHaveBeenCalledOnce();
  await click('停止体检'); await act(async () => finish(report));
  expect(document.querySelector('[aria-label="延时体检报告"]')).toBeNull();
});

test('finding preview navigates only related files and restores focus to the report', async () => {
  const next = { ...file, path: '/photos/PANA451/P1000001.JPG', name: 'P1000001.JPG', stem: 'P1000001', identity: { ...file.identity, ino: 2 } };
  const unrelated = { ...file, path: '/photos/unrelated.JPG', name: 'unrelated.JPG', stem: 'unrelated' };
  vi.mocked(window.photography.auditTimelapse).mockResolvedValueOnce({ ...report, files: [file, unrelated, next], issues: [{ ...report.issues[0], paths: [file.path, next.path] }] });
  await click('开始体检'); await click('预览相关照片');
  expect(document.querySelector('.file-preview__position')?.textContent).toBe('1 / 2');
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true })));
  expect(document.querySelector('.file-preview__identity code')?.textContent).toBe(next.path);
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })));
  expect(document.querySelector('[aria-label="延时体检报告"]')).not.toBeNull();
  expect(document.activeElement?.textContent).toBe('预览相关照片');
});
test('related comparison opens the exact issue pair and Escape returns to the retained report', async () => {
  const next = { ...file, path: '/photos/PANA451/P1000001.JPG', name: 'P1000001.JPG', stem: 'P1000001', identity: { ...file.identity, ino: 2 } };
  vi.mocked(window.photography.auditTimelapse).mockResolvedValueOnce({ ...report, files: [file, next], issues: [{ ...report.issues[0], paths: [file.path, next.path] }] });
  await click('开始体检'); await click('对比相关照片');
  expect(document.querySelectorAll('.photo-comparison__cell')).toHaveLength(2);
  expect([...document.querySelectorAll('.photo-comparison__identity small')].map(node => node.textContent)).toEqual(['/photos/PANA450', '/photos/PANA451']);
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })));
  expect(document.querySelector('.photo-comparison')).toBeNull(); expect(document.querySelector('[aria-label="延时体检报告"]')).not.toBeNull();
  expect(document.activeElement?.textContent).toBe('对比相关照片');
});
test('large duplicate candidate groups explicitly compare only the first four unique related photos', async () => {
  const group = Array.from({ length: 6 }, (_, i) => ({ ...file, path: `/photos/${i}.JPG`, name: `${i}.JPG`, stem: String(i), identity: { ...file.identity, ino: i } }));
  vi.mocked(window.photography.auditTimelapse).mockResolvedValueOnce({ ...report, files: group, issues: [{ code: 'duplicate-content', severity: 'warning', message: '相同内容', paths: [group[0].path, ...group.map(item => item.path)] }] });
  await click('开始体检'); expect(document.querySelector('.audit-findings summary')?.textContent).toContain('共 6 个路径');
  await click('对比前 4 张相关照片'); expect(document.querySelectorAll('.photo-comparison__cell')).toHaveLength(4);
  expect([...document.querySelectorAll('.photo-comparison__identity strong')].map(node => node.textContent)).toEqual(['0.JPG', '1.JPG', '2.JPG', '3.JPG']);
});
