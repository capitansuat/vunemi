import {mkdtempSync,readFileSync,rmSync,writeFileSync,mkdirSync,symlinkSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {KeyCrypto,Vault,VaultServer} from '@vunemi/vault';
import type {ChatModel} from '@vunemi/agent-core';
import {PrivateMemoryArchive,relevantExcerpts,documentId,PROFILE_MAX} from '../../src/main/memory/private-archive.js';
import {PrivateMemoryImport,draftProfile,profileFacts,profileSources,readMemoryFolder} from '../../src/main/memory/private-import.js';
import {servePrivateMemory} from '../../src/vault-process/private-memory.js';
let dir:string,crypto:KeyCrypto;
beforeEach(()=>{dir=mkdtempSync(join(tmpdir(),'vunemi-private-memory-'));crypto=new KeyCrypto();crypto.unlock(randomBytes(32));});
afterEach(()=>rmSync(dir,{recursive:true,force:true}));
const inputs=()=>[{path:'profile.md',text:'Suat is a product analyst. PROFILE_SECRET_SENTINEL'},{path:'people/Mira.md',text:'Mira is an accountant. OTHER_PERSON_SENTINEL'},{path:'topics/Unity.md',text:'Unity game development uses C# scripts. TOPIC_SECRET_SENTINEL'}];
describe('encrypted private memory',()=>{
 it('encrypts profile, titles and contents and reopens with the same key',()=>{
  const store=new PrivateMemoryArchive(dir,crypto),saved=store.import(0,'Suat','Suat is an analyst.',inputs());
  expect(saved.imported).toBe(3);const bytes=readFileSync(join(dir,'private-memory.enc'));
  for(const text of ['Suat','profile.md','people/Mira.md','PROFILE_SECRET_SENTINEL','OTHER_PERSON_SENTINEL','TOPIC_SECRET_SENTINEL'])expect(bytes.includes(Buffer.from(text))).toBe(false);
  expect(statSync(join(dir,'private-memory.enc')).mode&0o777).toBe(0o600);
  const reopened=new PrivateMemoryArchive(dir,crypto);expect(reopened.snapshot()).toEqual(saved.snapshot);expect(reopened.document(documentId('people/Mira.md')).text).toContain('OTHER_PERSON_SENTINEL');
 });
 it('fails closed on lock, wrong key and tampering without overwriting the archive',()=>{
  const store=new PrivateMemoryArchive(dir,crypto);store.import(0,'Suat','Profile',inputs());const file=join(dir,'private-memory.enc'),original=readFileSync(file);
  const locked=new PrivateMemoryArchive(dir,new KeyCrypto());expect(()=>locked.snapshot()).toThrow();expect(()=>locked.saveProfile(1,'Suat','x')).toThrow();
  const wrong=new KeyCrypto();wrong.unlock(randomBytes(32));expect(()=>new PrivateMemoryArchive(dir,wrong).snapshot()).toThrow();expect(readFileSync(file)).toEqual(original);
  const corrupt=Buffer.from(original);corrupt[corrupt.length-1]=corrupt.at(-1)!^1;writeFileSync(file,corrupt);expect(()=>store.saveProfile(1,'Suat','overwrite')).toThrow();expect(readFileSync(file)).toEqual(corrupt);
  writeFileSync(file,original.subarray(0,10));expect(()=>store.snapshot()).toThrow();
 });
 it('preserves edits on repeated import and enforces revision and identity',()=>{
  const store=new PrivateMemoryArchive(dir,crypto),first=store.import(0,'Suat','Profile',inputs()),id=documentId('profile.md');
  const edited=store.updateDocument(first.snapshot.revision,id,'User reviewed edit');expect(()=>store.saveProfile(first.snapshot.revision,'Suat','Stale')).toThrow();expect(()=>store.saveProfile(edited.revision,'Mira','Different person')).toThrow();
  expect(store.import(edited.revision,'Suat','Updated summary',inputs())).toMatchObject({imported:0,skipped:3});expect(store.document(id).text).toBe('User reviewed edit');
 });
 it('validates every entry before writing and bounds stored content',()=>{
  const store=new PrivateMemoryArchive(dir,crypto);expect(()=>store.import(0,'Suat','Profile',[...inputs(),{path:'../escape.md',text:'bad'}])).toThrow();expect(store.snapshot().documents).toEqual([]);
  expect(()=>store.saveProfile(0,'Suat','x'.repeat(PROFILE_MAX+1))).toThrow();expect(()=>store.import(0,'Suat','',[{path:'profile.md',text:'x'.repeat(256*1024+1)}])).toThrow();
 });
 it('clears only private memory and allows a new owner after clearing',()=>{
  const store=new PrivateMemoryArchive(dir,crypto);store.import(0,'Suat','Profile',inputs());writeFileSync(join(dir,'unrelated'),'keep');store.clear();expect(store.snapshot().documents).toHaveLength(0);expect(readFileSync(join(dir,'unrelated'),'utf8')).toBe('keep');expect(store.saveProfile(0,'Mira','New profile').owner).toBe('Mira');
 });
 it('registers internal Vault operations using the existing key',async()=>{
  const server=new VaultServer(new Vault(dir,crypto));servePrivateMemory(server,dir,crypto);expect(await server.handle('privateMemory.import',[0,'Suat','Profile',inputs()])).toMatchObject({imported:3});expect(await server.handle('privateMemory.context',['Unity game development'])).toMatchObject({summary:'Profile',excerpts:[{title:'topics/Unity.md'}]});await expect(server.handle('privateMemory.arbitrary',[])).rejects.toThrow();
 });
});
describe('bounded relevance',()=>{
 it('returns no unrelated notes and sends at most three short excerpts',()=>{
  expect(relevantExcerpts(inputs(),'How is the weather today?')).toEqual([]);
  const docs=Array.from({length:20},(_,i)=>({path:`topics/unity-${i}.md`,text:('Unity game development '+i+' ').repeat(500)})),hits=relevantExcerpts(docs,'Unity game development');expect(hits).toHaveLength(3);expect(hits.reduce((n,h)=>n+h.text.length+h.title.length,0)).toBeLessThanOrEqual(4000);expect(hits.every(h=>h.text.length<=1200)).toBe(true);
  expect(relevantExcerpts(inputs(),'Sadece bana bunun hakkında bir şey yaz lütfen')).toEqual([]);
 });
 it('keeps other people out of profile sources while allowing topic retrieval',()=>{
  expect(relevantExcerpts(inputs(),'Mira accountant')[0]?.title).toBe('people/Mira.md');expect(profileSources(inputs(),'Existing profile').join()).not.toContain('OTHER_PERSON_SENTINEL');
 });
});
describe('owner-only profile review',()=>{
 it('only supplies root personal files and current profile to the model',()=>{
  const sources=profileSources([...inputs(),{path:'projects/Suat/profile.md',text:'PROJECT_SENTINEL'},{path:'preferences.md',text:'Preferences'}],'Current profile');expect(sources).toHaveLength(3);expect(sources.join()).not.toMatch(/OTHER_PERSON_SENTINEL|PROJECT_SENTINEL|TOPIC_SECRET_SENTINEL/);
 });
 it('rejects incorrect subjects, other people, invented evidence and missing checks',()=>{
  const source='Suat is a product analyst. Mira is an accountant.',fact={subject:'Suat',text:'Suat is a product analyst.',quote:'Suat is a product analyst.',others:[]};
  expect(profileFacts(JSON.stringify([fact,{...fact,subject:'Mira'},{...fact,others:['Mira']},{...fact,quote:'invented evidence'},{...fact,others:undefined}]),'Suat',[source])).toEqual([fact]);expect(profileFacts('not JSON','Suat',[source])).toEqual([]);
 });
 it('verifies proposals separately and rejects rewritten reviewer facts',async()=>{
  const source='Suat is a product analyst. Suat uses TypeScript.',a={subject:'Suat',text:'Suat is a product analyst.',quote:'Suat is a product analyst.',others:[]},b={subject:'Suat',text:'Suat uses TypeScript.',quote:'Suat uses TypeScript.',others:[]};
  const chat=vi.fn().mockResolvedValueOnce({text:JSON.stringify([a,b])}).mockResolvedValueOnce({text:JSON.stringify([a,{...b,text:'Mira uses TypeScript.'}])});const draft=await draftProfile({chat} as unknown as ChatModel,'Suat',[{path:'profile.md',text:source}],'',async t=>t);expect(draft.summary).toBe(a.text);expect(draft.warning).toBeTruthy();expect(chat).toHaveBeenCalledTimes(2);for(const call of chat.mock.calls)expect(call[0].tools).toEqual([]);
 });
});
describe('folder import and review tokens',()=>{
 it('ignores symlinks and non-Markdown files in an extracted folder',async()=>{
  mkdirSync(join(dir,'source/people'),{recursive:true});writeFileSync(join(dir,'source/profile.md'),'Profile');writeFileSync(join(dir,'source/people/Mira.md'),'Mira');writeFileSync(join(dir,'source/photo.txt'),'ignore');writeFileSync(join(dir,'outside.md'),'outside');symlinkSync(join(dir,'outside.md'),join(dir,'source/link.md'));symlinkSync(join(dir,'source'),join(dir,'source/cycle'));expect((await readMemoryFolder(join(dir,'source'))).map(d=>d.path)).toEqual(['people/Mira.md','profile.md']);
 });
 it('does not save a preview and commits only selected IDs with the edited summary',async()=>{
  const store=new PrivateMemoryArchive(dir,crypto),service=new PrivateMemoryImport({snapshot:async()=>store.snapshot(),draft:async()=>({summary:'Draft',warning:null}),commit:async(...args)=>store.import(...args)}),preview=await service.preview('Suat',inputs(),'vunemi:local');expect(store.snapshot().revision).toBe(0);expect(preview.documents.find(d=>d.title.startsWith('people/'))?.otherPerson).toBe(true);await expect(service.commit(preview.token,['../../bad'],'Profile')).rejects.toThrow();const result=await service.commit(preview.token,[documentId('profile.md')],'Edited profile');expect(result.imported).toBe(1);expect(result.snapshot.summary).toBe('Edited profile');await expect(service.commit(preview.token,[documentId('profile.md')],'Again')).rejects.toThrow();
 });
 it('rejects an import after another profile edit and invalidates cancelled model drafts',async()=>{
  const store=new PrivateMemoryArchive(dir,crypto),service=new PrivateMemoryImport({snapshot:async()=>store.snapshot(),draft:async()=>({summary:'Draft',warning:null}),commit:async(...args)=>store.import(...args)}),preview=await service.preview('Suat',inputs(),'vunemi:local');store.saveProfile(0,'Suat','Concurrent edit');await expect(service.commit(preview.token,[documentId('profile.md')],'Stale')).rejects.toThrow();
  let finish!:(value:{summary:string;warning:null})=>void;const pending=new PrivateMemoryImport({snapshot:async()=>store.snapshot(),draft:()=>new Promise(r=>{finish=r;}),commit:async(...args)=>store.import(...args)}),task=pending.preview('Suat',inputs(),'vunemi:local');await Promise.resolve();pending.clear();finish({summary:'Profile',warning:null});await expect(task).rejects.toThrow();expect(store.snapshot().summary).toBe('Concurrent edit');
 });
});
