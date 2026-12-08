/** Real CDP navigation in a disposable profile; controlled native attestation, not Electron visibility proof. */
import {it,expect,vi} from 'vitest';
import {createServer} from 'node:http';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {launchIsolatedChrome} from '../src/chrome.js';
import {PageDriver} from '../src/page.js';
import {BoundActions,type BoundAction} from '../src/bound-actions.js';
it.skipIf(process.env.VUNEMI_STRICT_FOLLOW_LIVE!=='1')('real exact-session offscreen link follows two commits with zero mouse input and preserves another tab',async()=>{
 const root=mkdtempSync(join(tmpdir(),'strict-follow-live-'));
 const server=createServer((req,res)=>{res.setHeader('content-type','text/html');res.end(`<title>${req.url}</title><h1>${req.url}</h1><a style="position:absolute;top:5000px" href="${req.url==='/start'?'/article1':'/article2'}">Read article</a>`);});
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const address=server.address();if(!address||typeof address==='string')throw Error('No fixture port');const base=`http://127.0.0.1:${address.port}`;
 const backend=await launchIsolatedChrome({userDataDir:join(root,'profile'),headless:true});
 try{
  const user=(await backend.listTabs())[0]!,userDriver=await PageDriver.attach(await backend.attach(user.targetId));await userDriver.navigate(`${base}/user`);
  const target=await backend.openTab('about:blank',{background:true}),session=await backend.attach(target),send=vi.spyOn(session,'send'),driver=await PageDriver.attach(session);await driver.navigate(`${base}/start`);
  const actions=new BoundActions({operationJournalPath:join(root,'journal'),observeHost:async()=>({unlocked:true,foregroundPid:12,cursor:{x:1,y:1}})},async()=>({targetId:target,ownerId:'controlled-fixture-owner',kind:'owned-web-content',hostPid:12,backgroundInputEpoch:1,driver,assertOwned:async()=>{if(!(await backend.listTabs()).some(t=>t.targetId===target))throw Error('target gone');},assertNavigationAllowed:async url=>{if(new URL(url).origin!==base)throw Error('outside fixture');}}));
  for(const path of ['/article1','/article2']){
   const observed=await actions.observe('run'),ref=observed.readback.labels?.find(l=>l.name==='Read article')?.ref;expect(ref).toBeTypeOf('number');
   const args:BoundAction={bindingId:observed.bindingId,action:'click',ref:ref!};
   await expect(driver.strictPrepare(args)).rejects.toThrow(/visible/);
   await actions.check(args,'run');expect(await actions.cover(args,'run')).toBe('127.0.0.1');
   const result=await actions.act(args,{runId:'run',signal:new AbortController().signal,assertToolActive(){}});
   expect(result.observation?.url).toBe(`${base}${path}`);expect(result.observation?.loaderId).not.toBe(observed.loaderId);
   expect((await userDriver.location()).url).toBe(`${base}/user`);
  }
  expect(send.mock.calls.filter(([method])=>method==='Input.dispatchMouseEvent')).toHaveLength(0);
  expect(send.mock.calls.filter(([method])=>method==='Page.navigate').map(([,params])=>params?.url)).toEqual([`${base}/start`,`${base}/article1`,`${base}/article2`]);
 }finally{await backend.close();await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));rmSync(root,{recursive:true,force:true});}
},45000);
