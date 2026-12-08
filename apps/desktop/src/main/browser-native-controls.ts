import { Menu, webContents, type BrowserWindow } from 'electron';
import { t } from '@vunemi/i18n';
import type { EmbeddedBrowser } from './embedded-browser.js';
import type { BrowserSelection, BrowserSelectionAction } from '../shared/browser-experience.js';
import { browserShortcut, type BrowserShortcut } from '../shared/browser-shortcuts.js';
import { safeBrowserUrl } from './browser-library.js';
export function contextSelection(params:{selectionText?:string;isEditable?:boolean;inputFieldType?:string},tab:{id:string;url:string;title:string},action:BrowserSelectionAction):BrowserSelection|null {
  if (params.isEditable || (params.inputFieldType && params.inputFieldType !== 'none') || typeof params.selectionText !== 'string') return null;
  const text = params.selectionText.trim(), url = safeBrowserUrl(tab.url);
  if (!url || !text || text.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(text)) return null;
  return {tabId:tab.id,url,title:tab.title.replace(/[\p{Cc}\p{Cf}]/gu,'').slice(0,300),text,action};
}
interface Options {
  embedded: EmbeddedBrowser;
  window:()=>BrowserWindow|null;
  canUse:()=>boolean;
  canShortcut:()=>boolean;
  sessionId:()=>string;
  selection:(value:BrowserSelection)=>void;
  shortcut:(value:BrowserShortcut)=>void;
}
/** Native UI events only. Agent-active keyboard forwarding is disabled so page
 * key injection cannot invoke application controls outside its tool scope. */
export class NativeBrowserControls {
  private readonly wired = new Map<string,()=>void>();
  private readonly off:()=>void;
  constructor(private readonly opts:Options) { this.off=opts.embedded.onState(()=>this.refresh());this.refresh(); }
  private refresh():void {
    const ids=new Set(this.opts.embedded.state.tabs.map(tab=>tab.id));
    for(const [id,off] of this.wired)if(!ids.has(id)){off();this.wired.delete(id);}
    for(const id of ids){
      if(this.wired.has(id))continue;
      const wc=webContents.fromId(Number(id));if(!wc||wc.isDestroyed())continue;
      try{this.opts.embedded.strictTarget(id);}catch{continue;}
      const onInput=(event:Electron.Event,input:Electron.Input)=>{
        if(input.type!=='keyDown'||!this.opts.canUse()||this.opts.embedded.state.activeId!==id)return;
        const shortcut=browserShortcut(input,process.platform);if(!shortcut)return;
        event.preventDefault();
        if(input.isAutoRepeat||!this.opts.canShortcut())return;
        if(['address','new-tab','find'].includes(shortcut))this.opts.window()?.webContents.focus();
        this.opts.shortcut(shortcut);
      };
      const onContext=(_event:Electron.Event,params:Electron.ContextMenuParams)=>{
        const win=this.opts.window(),tab=this.opts.embedded.state.tabs.find(tab=>tab.id===id);
        if(!win||win.isDestroyed()||!win.isFocused()||!this.opts.canUse()||!tab||this.opts.embedded.state.activeId!==id)return;
        const first=contextSelection(params,tab,'explain');if(!first)return;
        const session=this.opts.sessionId(),sourceUrl=wc.getURL();
        const actions:BrowserSelectionAction[]=['explain','translate','note','watch'];
        const labels={explain:t('browser.selectionExplain'),translate:t('browser.selectionTranslate'),note:t('browser.selectionNote'),watch:t('browser.selectionWatch')};
        Menu.buildFromTemplate(actions.map(action=>({label:labels[action],click:()=>{
          if(!this.opts.canUse()||this.opts.sessionId()!==session||wc.isDestroyed()||wc.getURL()!==sourceUrl||this.opts.embedded.state.activeId!==id)return;
          this.opts.selection({...first,action});this.opts.window()?.webContents.focus();
        }}))).popup({window:win});
      };
      wc.on('before-input-event',onInput);wc.on('context-menu',onContext);
      this.wired.set(id,()=>{if(!wc.isDestroyed()){wc.removeListener('before-input-event',onInput);wc.removeListener('context-menu',onContext);}});
    }
  }
  stop():void {this.off();for(const off of this.wired.values())off();this.wired.clear();}
}
