import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { TimelapseAuditService } from '../src/main/services/timelapse-audit';
import type { MediaMetadata, TimelapseAuditRequest, TimelapseAuditProgress } from '../src/shared/contracts';
let root: string;
const id='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const reader=vi.fn<(file: string, signal?: AbortSignal)=>Promise<MediaMetadata>>();
const meta=(file: string): MediaMetadata=>({path:file,source:'exiv2',fields:[{group:'Exif',label:'Exif.Photo.DateTimeOriginal',value:'2026:10:16 10:00:00'}],summary:[]});
beforeEach(async()=>{root=await fs.mkdtemp(path.join(os.tmpdir(),'timelapse-audit-')); reader.mockReset().mockImplementation(async file=>meta(file));});
afterEach(async()=>{await fs.rm(root,{recursive:true,force:true});});
const request=(extra: Partial<TimelapseAuditRequest>={}): TimelapseAuditRequest=>({id,folders:[root],checkDuplicates:false,...extra});
async function fixture(name:string,bytes='photo'){const file=path.join(root,name);await fs.writeFile(file,bytes);return file;}

test('ordered direct scan ignores video/hidden/subdirectories, detects hashes and preserves source bytes/properties',async()=>{
  const a=await fixture('P1009999.JPG'),b=await fixture('copy.JPG'),unique=await fixture('unique.RW2','different length');
  await fixture('video.MP4'); await fixture('.hidden.JPG'); await fs.mkdir(path.join(root,'child')); await fs.writeFile(path.join(root,'child','P1000001.JPG'),'nested');
  const before=await fs.lstat(a),bytes=await fs.readFile(a); const progress:TimelapseAuditProgress[]=[];
  const result=await new TimelapseAuditService(reader).run(request({checkDuplicates:true}),p=>progress.push(p));
  expect(result.files.map(file=>file.path)).toEqual([b,a,unique]); expect(result.duplicateCandidates).toBe(2); expect(result.issues.find(issue=>issue.code==='duplicate-content')?.paths).toEqual([b,a]);
  expect(progress.at(-1)).toMatchObject({phase:'verify',completed:3,total:3}); const after=await fs.lstat(a);
  expect(await fs.readFile(a)).toEqual(bytes); for(const key of ['size','mtimeMs','ctimeMs','ino','dev','mode','uid','gid']as const)expect(after[key]).toBe(before[key]);
});
test('disabled duplicate check is explicit and no content findings are fabricated',async()=>{
  await fixture('a.JPG');await fixture('b.JPG');const result=await new TimelapseAuditService(reader).run(request(),()=>{});expect(result.duplicatesChecked).toBe(false);expect(result.duplicateCandidates).toBe(0);
});
test('same-directory RAW+JPEG companions are counted once, folder order is explicit',async()=>{
  const first=path.join(root,'PANA450'),second=path.join(root,'PANA451');await fs.mkdir(first);await fs.mkdir(second);
  for(const name of ['P1009999.JPG','P1009999.RW2'])await fs.writeFile(path.join(first,name),'photo');await fs.writeFile(path.join(second,'P1000001.JPG'),'photo');
  const result=await new TimelapseAuditService(reader).run(request({folders:[first,second]}),()=>{});expect(result.frames).toBe(2);expect(result.issues.some(issue=>issue.code==='rollover')).toBe(true);
});
test('symlink photos are reported unreadable; symlink folders and physical duplicates are rejected',async()=>{
  const target=await fixture('a.JPG');await fs.symlink(target,path.join(root,'link.JPG'));
  const service=new TimelapseAuditService(reader);const result=await service.run(request(),()=>{});expect(result.files).toHaveLength(1);expect(result.issueCounts.unreadable).toBe(1);
  await fs.symlink(root,path.join(root,'alias'));await expect(service.run(request({folders:[path.join(root,'alias')]}),()=>{})).rejects.toThrow('真实目录');
  await expect(service.run(request({folders:[root,root]}),()=>{})).rejects.toThrow('重复');
});
test('warnings and source changes never supply trusted capture times or duplicate hashes',async()=>{
  const a=await fixture('a.JPG'),b=await fixture('b.JPG');
  reader.mockImplementation(async file=>{if(file===a){await fs.writeFile(file,'changed-size');return meta(file);}return{...meta(file),warning:'EXIF failed'};});
  const result=await new TimelapseAuditService(reader).run(request({checkDuplicates:true}),()=>{});expect(result.metadataFailures).toBe(2);expect(result.captureTimes).toBe(0);expect(result.duplicateCandidates).toBe(0);expect(result.issueCounts.unreadable).toBeGreaterThan(0);
});
test('stopping aborts active metadata, bounds concurrency, discards partial results and allows a new run',async()=>{
  for(let i=0;i<10;i++)await fixture(`${i}.JPG`);
  const service=new TimelapseAuditService(reader);let entered!:()=>void;const started=new Promise<void>(resolve=>{entered=resolve;});
  reader.mockImplementation((file,signal)=>new Promise((_,reject)=>{entered();signal!.addEventListener('abort',()=>reject(signal!.reason),{once:true});}));
  const pending=service.run(request(),()=>{});await started;
  await expect(service.run(request(),()=>{})).rejects.toThrow('正在运行');service.cancel('wrong-id');expect(reader.mock.calls.length).toBeLessThanOrEqual(4);
  service.cancel(id);await expect(pending).rejects.toThrow('停止');expect(reader.mock.calls.length).toBeLessThanOrEqual(4);
  reader.mockImplementation(async file=>meta(file));expect((await service.run(request(),()=>{})).files).toHaveLength(10);
});
test('cancel during streamed hashing stops the job without emitting a completed report',async()=>{
  await fixture('a.JPG','a'.repeat(2*1024*1024));await fixture('b.JPG','a'.repeat(2*1024*1024));
  const service=new TimelapseAuditService(reader);await expect(service.run(request({checkDuplicates:true}),p=>{if(p.phase==='hash')service.cancel(id);})).rejects.toThrow('停止');
});
test('directory changes during analysis are visible in the report',async()=>{
  await fixture('a.JPG');reader.mockImplementation(async file=>{await fixture('late.JPG');return meta(file);});
  const result=await new TimelapseAuditService(reader).run(request(),()=>{});expect(result.issues.some(issue=>issue.code==='unreadable'&&issue.message.includes('文件夹'))).toBe(true);
});

test('large incomplete sets bound report rows while retaining complete issue counts', async () => {
  for (let start = 0; start < 2600; start += 64) await Promise.all(Array.from({ length: Math.min(64, 2600 - start) }, (_, i) => fixture(`P${String(start + i).padStart(4, '0')}.JPG`, '')));
  reader.mockImplementation(async file => ({ ...meta(file), warning: 'missing EXIF' }));
  const result = await new TimelapseAuditService(reader).run(request(), () => {});
  expect(result.files).toHaveLength(2600); expect(result.issues).toHaveLength(5000);
  expect(result.issueCounts).toMatchObject({ metadata: 2600, 'missing-time': 2600 }); expect(result.omittedIssues).toBe(200);
});
