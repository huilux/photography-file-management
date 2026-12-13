import { beforeEach, expect, test, vi } from 'vitest';
import { registerTimelapseAudit } from '../src/main/timelapse-audit-ipc';
import { timelapseAuditRequestSchema } from '../src/main/validation';
import { IPC } from '../src/shared/ipc-channels';
const mocks=vi.hoisted(()=>({handlers:new Map<string,(...args:any[])=>any>()}));
vi.mock('electron',()=>({ipcMain:{handle:(channel:string,handler:(...args:any[])=>any)=>mocks.handlers.set(channel,handler)}}));
const id='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const request={id,folders:['/photos/PANA450','/photos/PANA451'],checkDuplicates:false};
let service:{run:ReturnType<typeof vi.fn>;cancel:ReturnType<typeof vi.fn>};
let sender:{mainFrame:object;send:ReturnType<typeof vi.fn>},event:{sender:typeof sender;senderFrame:object};
beforeEach(()=>{mocks.handlers.clear();sender={mainFrame:{},send:vi.fn()};event={sender,senderFrame:sender.mainFrame};service={run:vi.fn().mockResolvedValue({id}),cancel:vi.fn()};registerTimelapseAudit(()=>({isDestroyed:()=>false,webContents:sender})as never,service as never);});
test('only the current main frame can run or cancel validated jobs',async()=>{
  expect(await mocks.handlers.get(IPC.timelapseAudit)!(event,request)).toEqual({id});expect(service.run.mock.calls[0][0]).toEqual(request);
  mocks.handlers.get(IPC.timelapseCancel)!(event,id);expect(service.cancel).toHaveBeenCalledWith(id);
  await expect(mocks.handlers.get(IPC.timelapseAudit)!({...event,senderFrame:{}},request)).rejects.toThrow('当前应用');
  expect(()=>mocks.handlers.get(IPC.timelapseCancel)!({...event,sender:{}},id)).toThrow('当前应用');
  await expect(mocks.handlers.get(IPC.timelapseAudit)!(event,{...request,folders:['relative']})).rejects.toThrow();
  expect(()=>mocks.handlers.get(IPC.timelapseCancel)!(event,'invalid')).toThrow();
});
test('progress is scoped to the requesting frame and a replaced frame cancels the job',async()=>{
  service.run.mockImplementation(async(_request,progress)=>{progress({id,phase:'metadata',completed:1,total:2});sender.mainFrame={};progress({id,phase:'verify',completed:1,total:2});return{id};});
  await expect(mocks.handlers.get(IPC.timelapseAudit)!(event,request)).rejects.toThrow('当前应用');
  expect(sender.send).toHaveBeenCalledTimes(1);expect(sender.send).toHaveBeenCalledWith(IPC.timelapseProgress,{id,phase:'metadata',completed:1,total:2});expect(service.cancel).toHaveBeenCalledWith(id);
});
test.each([{folders:[]},{folders:Array.from({length:33},(_,i)=>`/photos/${i}`)},{folders:['/photos','/photos/']},{expectedIntervalSeconds:0},{expectedIntervalSeconds:Infinity},{extra:'not allowed'}])('rejects invalid audit scope %j',patch=>{
  expect(timelapseAuditRequestSchema.safeParse({...request,...patch}).success).toBe(false);
});
