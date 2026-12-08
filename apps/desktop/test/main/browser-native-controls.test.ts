import { expect, it, vi } from 'vitest';
vi.mock('electron',()=>({Menu:{},webContents:{}}));
import { contextSelection } from '../../src/main/browser-native-controls.js';
import { browserShortcut } from '../../src/shared/browser-shortcuts.js';
const tab={id:'1',url:'https://example.com/page',title:'Page'};
it('only quotes bounded noneditable text from the displayed page',()=>{expect(contextSelection({selectionText:' Selected ',isEditable:false,inputFieldType:'none'},tab,'explain')).toMatchObject({text:'Selected',tabId:'1',url:tab.url});expect(contextSelection({selectionText:'password',inputFieldType:'password'},tab,'note')).toBeNull();expect(contextSelection({selectionText:'text',isEditable:true},tab,'note')).toBeNull();expect(contextSelection({selectionText:'x'.repeat(2001)},tab,'note')).toBeNull();expect(contextSelection({selectionText:'code'},{...tab,url:'https://example.com/callback?code=secret'},'note')).toBeNull();});
it('uses the platform primary modifier without taking normal editing keys',()=>{expect(browserShortcut({key:'l',meta:true},'darwin')).toBe('address');expect(browserShortcut({key:'f',control:true},'darwin')).toBeNull();expect(browserShortcut({key:'f',control:true},'win32')).toBe('find');expect(browserShortcut({key:'t',control:true,shift:true},'linux')).toBe('restore-tab');expect(browserShortcut({key:'c',meta:true},'darwin')).toBeNull();expect(browserShortcut({key:'l',meta:true,alt:true},'darwin')).toBeNull();});
it('suppresses privileged page shortcuts while an agent run owns input',async()=>{const {EventEmitter}=await import('node:events');const electron=await import('electron');const wc=Object.assign(new EventEmitter(),{isDestroyed:()=>false});(electron.webContents as any).fromId=()=>wc;const {NativeBrowserControls}=await import('../../src/main/browser-native-controls.js');const shortcut=vi.fn();const controls=new NativeBrowserControls({embedded:{state:{tabs:[{id:'1'}],activeId:'1'},onState:()=>()=>{},strictTarget:()=>({})} as any,window:()=>null,canUse:()=>true,canShortcut:()=>false,sessionId:()=> 's',selection:()=>{},shortcut});const event={preventDefault:vi.fn()};wc.emit('before-input-event',event,{type:'keyDown',key:'w',meta:process.platform==='darwin',control:process.platform!=='darwin',isAutoRepeat:false});expect(event.preventDefault).toHaveBeenCalledOnce();expect(shortcut).not.toHaveBeenCalled();controls.stop();});

it.each([true,false])('prevents repeated mapped keys from reaching Electron menus while shortcuts enabled=%s', async enabled=>{
  const {EventEmitter}=await import('node:events'); const electron=await import('electron');
  const wc=Object.assign(new EventEmitter(),{isDestroyed:()=>false}); (electron.webContents as any).fromId=()=>wc;
  const {NativeBrowserControls}=await import('../../src/main/browser-native-controls.js'); const shortcut=vi.fn();
  const focus=vi.fn(); const controls=new NativeBrowserControls({
    embedded:{state:{tabs:[{id:'1'}],activeId:'1'},onState:()=>()=>{},strictTarget:()=>({})} as any,
    window:()=>({webContents:{focus}} as any),canUse:()=>true,canShortcut:()=>enabled,
    sessionId:()=> 's',selection:()=>{},shortcut,
  });
  const input={type:'keyDown',key:'w',meta:process.platform==='darwin',control:process.platform!=='darwin'};
  try {
    const press={preventDefault:vi.fn()}; wc.emit('before-input-event',press,{...input,isAutoRepeat:false});
    expect(press.preventDefault).toHaveBeenCalledOnce(); expect(shortcut).toHaveBeenCalledTimes(enabled?1:0);
    if(enabled)expect(shortcut).toHaveBeenCalledWith('close-tab');
    for(let repeat=0;repeat<3;repeat++){
      const event={preventDefault:vi.fn()}; wc.emit('before-input-event',event,{...input,isAutoRepeat:true});
      expect(event.preventDefault).toHaveBeenCalledOnce();
      expect(shortcut).toHaveBeenCalledTimes(enabled?1:0);
    }
    // Repeated focus shortcuts must not steal focus or forward application input either.
    const address={preventDefault:vi.fn()}; wc.emit('before-input-event',address,{...input,key:'l',isAutoRepeat:true});
    expect(address.preventDefault).toHaveBeenCalledOnce(); expect(focus).not.toHaveBeenCalled();
  } finally {controls.stop();}
});
it.each([true,false])('leaves normal typing, copy and key-up untouched while shortcuts enabled=%s',async enabled=>{
  const {EventEmitter}=await import('node:events'); const electron=await import('electron');
  const wc=Object.assign(new EventEmitter(),{isDestroyed:()=>false}); (electron.webContents as any).fromId=()=>wc;
  const {NativeBrowserControls}=await import('../../src/main/browser-native-controls.js'); const shortcut=vi.fn();
  const controls=new NativeBrowserControls({
    embedded:{state:{tabs:[{id:'1'}],activeId:'1'},onState:()=>()=>{},strictTarget:()=>({})} as any,
    window:()=>null,canUse:()=>true,canShortcut:()=>enabled,sessionId:()=> 's',selection:()=>{},shortcut,
  });
  const primary={meta:process.platform==='darwin',control:process.platform!=='darwin'};
  try {
    for(const input of [
      {type:'keyDown',key:'a',isAutoRepeat:true},
      {type:'keyDown',key:'c',...primary,isAutoRepeat:true},
      {type:'keyUp',key:'w',...primary,isAutoRepeat:true},
    ]){
      const event={preventDefault:vi.fn()}; wc.emit('before-input-event',event,input);
      expect(event.preventDefault).not.toHaveBeenCalled();
    }
    expect(shortcut).not.toHaveBeenCalled();
  }finally{controls.stop();}
});
