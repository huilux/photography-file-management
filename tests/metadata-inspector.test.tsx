/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import { MetadataInspector } from '../src/renderer/components/MetadataInspector';
import { PreviewPanel, initialCompareView } from '../src/renderer/components/PreviewPanel';
import type { FileDescriptor, PhotographyApi } from '../src/shared/contracts';
let root: Root;
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });

test('共用预览突出焦距快门光圈ISO，缺失参数明确标记且概要不重复', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root=createRoot(document.body.appendChild(document.createElement('div')));
  const file={path:'/photo.jpg',name:'photo.jpg',kind:'image',extension:'JPG',size:10,mtimeMs:1} as FileDescriptor;
  const summary=[
    {group:'拍摄',label:'焦距',value:'50.0 mm'},
    {group:'拍摄',label:'等效焦距',value:'75.0 mm'},
    {group:'拍摄',label:'快门',value:'1/250 s'},
    {group:'拍摄',label:'光圈',value:'F5.6'},
  ];
  await act(async()=>root.render(<MetadataInspector file={file} onClose={vi.fn()} metadata={{path:file.path,source:'exiv2',summary,fields:summary}} />));
  const exposure=document.querySelector('[aria-label="拍摄参数"]');
  expect(exposure?.textContent).toContain('焦距50.0 mm');
  expect(exposure?.textContent).toContain('1/250 s');
  expect(exposure?.textContent).toContain('F5.6');
  expect(exposure?.textContent).toContain('ISO—');
  expect(exposure?.querySelector('dd[title*="等效 75.0 mm"]')).not.toBeNull();
  expect(document.querySelector('.metadata-fields')?.textContent).not.toContain('50.0 mm');
  expect(document.querySelector('.metadata-fields')?.textContent).not.toContain('1/250 s');
  expect(document.querySelector('.metadata-fields')?.textContent).toContain('75.0 mm');
  await act(async()=>document.querySelector<HTMLButtonElement>('[aria-label="全部元数据"]')!.click());
  expect(document.querySelector('[aria-label="拍摄参数"]')).not.toBeNull();
  expect(document.querySelector('.metadata-fields')?.textContent).toContain('50.0 mm');
  expect(document.querySelector('.metadata-fields')?.textContent).toContain('1/250 s');
});

test('缺失焦距时回退突出等效焦距', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root=createRoot(document.body.appendChild(document.createElement('div')));
  const file={path:'/equiv.jpg',name:'equiv.jpg',kind:'image',extension:'JPG',size:10,mtimeMs:1} as FileDescriptor;
  const summary=[{group:'拍摄',label:'等效焦距',value:'35 mm'}];
  await act(async()=>root.render(<MetadataInspector file={file} onClose={vi.fn()} metadata={{path:file.path,source:'exiv2',summary,fields:summary}} />));
  const exposure=document.querySelector('[aria-label="拍摄参数"]');
  expect(exposure?.textContent).toContain('等效焦距35 mm');
  expect(document.querySelector('.metadata-fields')?.textContent).not.toContain('35 mm');
});

test('收起检查器仍显示参数并标记降级结果，换到缺失参数或视频不残留旧值', async () => {
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});window.localStorage.clear();
  window.photography={getThumbnail:vi.fn().mockResolvedValue({dataUrl:null,source:'unavailable'})} as unknown as PhotographyApi;
  root=createRoot(document.body.appendChild(document.createElement('div')));
  const file={path:'/a.jpg',name:'a.jpg',stem:'a',kind:'image',extension:'JPG',size:10,mtimeMs:1,identity:{dev:1,ino:1,size:10,mtimeMs:1}} satisfies FileDescriptor;
  const metadata={path:file.path,source:'exiv2' as const,warning:'本次读取失败，保留已知字段',summary:[{group:'拍摄',label:'ISO',value:'800'}],fields:[]};
  const render=(next:FileDescriptor,value=metadata)=>root.render(<PreviewPanel file={next} metadata={value} compact view={initialCompareView()} onViewChange={vi.fn()} />);
  await act(async()=>render(file));
  expect(document.querySelector('.preview-inspector')).toBeNull();
  expect(document.querySelector('.preview-exposure-strip')?.textContent).toContain('800');
  expect(document.querySelector('.preview-exposure-strip')?.textContent).toContain('参数未完整确认');
  await act(async()=>render({...file,path:'/b.jpg',name:'b.jpg'},{...metadata,path:'/b.jpg',summary:[]}));
  expect(document.querySelector('.preview-exposure-strip')).toBeNull();
  await act(async()=>render({...file,path:'/clip.mp4',kind:'video'}));
  expect(document.querySelector('.preview-exposure-strip')).toBeNull();
});

test('预览检查器沿用概要/全部视图，原始字段搜索可清除且不隐藏失败重试', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(document.body.appendChild(document.createElement('div')));
  const retry = vi.fn();
  const file = { path: '/photo.jpg', name: 'photo.jpg', kind: 'image', extension: 'JPG', size: 10, mtimeMs: 1 } as FileDescriptor;
  await act(async () => root.render(<MetadataInspector file={file} onClose={vi.fn()} onRetry={retry} metadata={{
    path: file.path, source: 'exiv2', warning: '部分字段读取失败',
    summary: [{ group: '拍摄', label: '相机', value: 'Panasonic' }],
    fields: [{ group: 'Exif', label: 'Exif.Image.Model', value: 'DC-S5M2' }],
  }} />));
  const all = [...document.querySelectorAll('button')].find(e => e.textContent === '全部元数据');
  expect(all).toBeTruthy();
  await act(async () => all!.click());
  const input = document.querySelector<HTMLInputElement>('[aria-label="搜索当前文件元数据"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '不存在');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(document.body.textContent).toContain('没有匹配的字段');
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="重试读取元数据"]')!.click());
  expect(retry).toHaveBeenCalledOnce();
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="清除字段搜索"]')!.click());
  expect(document.querySelector('.metadata-list')?.textContent).toContain('DC-S5M2');
  expect(document.activeElement).toBe(input);
});
