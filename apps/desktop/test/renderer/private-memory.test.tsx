import {beforeEach,expect,it,vi} from 'vitest';
import {setLocale,t} from '@vunemi/i18n';
import type {PrivateMemorySnapshot} from '../../src/shared/ipc.js';
import {PrivateMemory} from '../../src/renderer/src/components/PrivateMemory.js';
const holder=vi.hoisted(()=>({hooks:[] as any[],index:0,effects:[] as (()=>unknown)[]}));
vi.mock('react',async load=>({...await load<typeof import('react')>(),useState:(initial:any)=>{const i=holder.index++;if(!(i in holder.hooks))holder.hooks[i]=typeof initial==='function'?initial():initial;return[holder.hooks[i],(next:any)=>{holder.hooks[i]=typeof next==='function'?next(holder.hooks[i]):next;}];},useRef:(value:any)=>{const i=holder.index++;return holder.hooks[i]??={current:value};},useEffect:(fn:()=>unknown)=>{if(!holder.effects.length)holder.effects.push(fn);}}));
vi.mock('../../src/renderer/src/store.js',()=>({useStore:Object.assign((pick:any)=>pick({model:'vunemi:local',running:false}),{getState:()=>({openSettings:vi.fn()})})}));
const api={choosePrivateMemoryFolder:vi.fn(),getPrivateMemory:vi.fn(),savePrivateProfile:vi.fn(),previewPrivateMemory:vi.fn(),commitPrivateMemory:vi.fn(),cancelPrivateMemory:vi.fn().mockResolvedValue(undefined),getPrivateMemoryDocument:vi.fn(),updatePrivateMemoryDocument:vi.fn()};
const empty:PrivateMemorySnapshot={revision:0,owner:'',summary:'',profileMax:1200,documents:[]};
const snapshot={...empty,revision:1,owner:'Suat',summary:'Suat is an analyst.',documents:[{id:'people',title:'people/Mira.md',chars:20,updatedAt:1}]};
const preview={token:'pending',revision:0,owner:'Suat',summary:'Owner-only draft',warning:null,documents:[{id:'profile',title:'profile.md',chars:20,exists:false,otherPerson:false},{id:'people',title:'people/Mira.md',chars:20,exists:false,otherPerson:true},{id:'existing',title:'topics/old.md',chars:20,exists:true,otherPerson:false}]};
const draw=()=>{holder.index=0;return PrivateMemory();};
function nodes(n:any):any[]{return !n||typeof n!=='object'?[]:[n,...[n.props?.children].flat(Infinity).flatMap(nodes)];}
const text=(n:any)=>nodes(n).flatMap(x=>[x.props?.children].flat(Infinity)).filter(x=>typeof x==='string').join('');
const button=(tree:any,label:string)=>nodes(tree).find(n=>n.type==='button'&&text(n)===label)!;
const settle=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
async function load(value=empty){api.getPrivateMemory.mockResolvedValue(value);draw();holder.effects[0]!();await settle();return draw();}
const ownerInput=(tree:any)=>nodes(tree).find(n=>n.type==='input'&&n.props.maxLength===100)!;
const summaryInput=(tree:any)=>nodes(tree).find(n=>n.type==='textarea'&&n.props.maxLength===1200)!;
beforeEach(()=>{holder.hooks=[];holder.effects=[];holder.index=0;vi.clearAllMocks();api.choosePrivateMemoryFolder.mockResolvedValue({token:'folder',name:'claude-memory',count:3});setLocale('en');vi.stubGlobal('window',{vunemi:api});});
it('generates a review draft without saving, then commits only selected notes and edited profile',async()=>{
 let tree=await load();expect(ownerInput(tree)).toBeUndefined();expect(button(tree,t('privateMemory.importFolder')).props.disabled).toBe(false);button(tree,t('privateMemory.importFolder')).props.onClick();await settle();tree=draw();expect(api.previewPrivateMemory).not.toHaveBeenCalled();ownerInput(tree).props.onChange({target:{value:'Suat'}});api.previewPrivateMemory.mockResolvedValue(preview);button(draw(),t('privateMemory.prepare')).props.onClick();await settle();tree=draw();expect(summaryInput(tree).props.value).toBe('Owner-only draft');expect(api.savePrivateProfile).not.toHaveBeenCalled();expect(api.commitPrivateMemory).not.toHaveBeenCalled();
 expect(api.previewPrivateMemory).toHaveBeenCalledExactlyOnceWith('Suat','vunemi:local','','folder');expect(nodes(tree).filter(n=>n.props?.type==='checkbox')).toHaveLength(0);button(tree,t('privateMemory.showFiles')).props.onClick();tree=draw();expect(nodes(tree).filter(n=>n.props?.type==='checkbox').map(n=>n.props.checked)).toEqual([true,true,false]);
 summaryInput(tree).props.onChange({target:{value:'My edited profile'}});api.commitPrivateMemory.mockResolvedValue({snapshot,imported:2,skipped:0});button(draw(),t('privateMemory.importSelected',{count:2})).props.onClick();await settle();expect(api.commitPrivateMemory).toHaveBeenCalledExactlyOnceWith('pending',['profile','people'],'My edited profile');expect(text(draw())).toContain(t('privateMemory.result',{imported:2,skipped:0}));
});
it('cancels an import and restores the existing summary',async()=>{
 let tree=await load(snapshot);api.previewPrivateMemory.mockResolvedValue({...preview,revision:1});button(tree,t('privateMemory.importFolder')).props.onClick();await settle();button(draw(),t('privateMemory.cancel')).props.onClick();await settle();expect(api.cancelPrivateMemory).toHaveBeenCalledWith('pending');expect(summaryInput(draw()).props.value).toBe(snapshot.summary);expect(api.commitPrivateMemory).not.toHaveBeenCalled();
});
it('edits an encrypted archive note using the loaded revision',async()=>{
 let tree=await load(snapshot);api.getPrivateMemoryDocument.mockResolvedValue({revision:1,id:'people',title:'people/Mira.md',text:'Mira is an accountant.'});button(tree,t('privateMemory.edit')).props.onClick();await settle();tree=draw();nodes(tree).find(n=>n.type==='textarea'&&n.props['aria-label']===t('privateMemory.editor')).props.onChange({target:{value:'Mira is my accountant.'}});api.updatePrivateMemoryDocument.mockResolvedValue({...snapshot,revision:2});button(draw(),t('privateMemory.saveNote')).props.onClick();await settle();expect(api.updatePrivateMemoryDocument).toHaveBeenCalledExactlyOnceWith(1,'people','Mira is my accountant.');expect(ownerInput(draw()).props.disabled).toBe(true);
});
it('preserves a rejected edit and shows an error instead of claiming success',async()=>{
 const tree=await load(snapshot);summaryInput(tree).props.onChange({target:{value:'Edited'}});api.savePrivateProfile.mockRejectedValue(Error('Revision changed'));button(draw(),t('privateMemory.saveProfile')).props.onClick();await settle();expect(summaryInput(draw()).props.value).toBe('Edited');expect(text(nodes(draw()).find(n=>n.props?.role==='alert'))).toContain('Revision changed');
});

it('cancels the first folder selection without retaining an unsaved owner',async()=>{
 let tree=await load();button(tree,t('privateMemory.importFolder')).props.onClick();await settle();ownerInput(draw()).props.onChange({target:{value:'Wrong owner'}});button(draw(),t('privateMemory.cancel')).props.onClick();await settle();button(draw(),t('privateMemory.importFolder')).props.onClick();await settle();expect(ownerInput(draw()).props.value).toBe('');expect(api.previewPrivateMemory).not.toHaveBeenCalled();
});
