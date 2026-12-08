import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('@vunemi/i18n', () => ({ t: (key: string) => key }));
import { BrowserDownloadList, BrowserFindControls, BrowserSiteControls, BrowserWorkspaceControls, BrowserLibraryFrame } from '../../src/renderer/src/components/BrowserEnhancements.js';
import type { ReactElement } from 'react';
const nodes = (n: any): any[] => !n || typeof n !== 'object' ? [] : [n, ...(Array.isArray(n.props?.children) ? n.props.children.flatMap(nodes) : nodes(n.props?.children))];
const controls = (n: ReactElement, type: string) => nodes(n).filter(n => n.type === type);
it('binds site changes to the exact safe origin and preserves other policy', () => {
 const onAction = vi.fn();
 const tree = BrowserSiteControls({origin:'https://example.com:8443', rule:{origin:'https://example.com:8443',agent:'block',downloads:'ask'},onAction});
 const [agent,downloads]=controls(tree,'select');
 expect(controls(agent,'option').map(n=>n.props.value)).toEqual(['allow','block']);
 expect(controls(downloads,'option').map(n=>n.props.value)).toEqual(['allow','ask','block']);
 downloads.props.onChange({target:{value:'allow'}});
 expect(onAction).toHaveBeenLastCalledWith({kind:'site',origin:'https://example.com:8443',agent:'block',downloads:'allow'});
 agent.props.onChange({target:{value:'unexpected'}});expect(onAction).toHaveBeenCalledTimes(1);
 expect(controls(BrowserSiteControls({origin:null,onAction}),'select')).toHaveLength(0);
 expect(controls(BrowserSiteControls({origin:'https://b.example',rule:{origin:'https://a.example',agent:'block',downloads:'block'},onAction}),'select')[0].props.value).toBe('allow');
});
it('only exposes cancellation for progressing downloads and uses the exact download ID', () => {
 const onAction=vi.fn();const tree=BrowserDownloadList({downloads:[{id:'d1',name:'a.pdf',received:4,total:10,state:'progressing'},{id:'d2',name:'b.pdf',received:10,total:10,state:'completed'}],onAction});
 const buttons=controls(tree,'button');expect(buttons).toHaveLength(1);buttons[0].props.onClick();expect(onAction).toHaveBeenCalledWith({kind:'cancel-download',id:'d1'});
 expect(renderToStaticMarkup(tree)).not.toContain('position:absolute');
});
it('find targets one tab, ignores IME Enter, supports reverse Enter and closes on Escape', () => {
 const onAction=vi.fn(),onClose=vi.fn();const tree=BrowserFindControls({tabId:'t2',text:'needle',onText:vi.fn(),onAction,onClose});
 const input=controls(tree,'input')[0];const event=(key:string,composing=false,shiftKey=false)=>({key,nativeEvent:{isComposing:composing},shiftKey,preventDefault:vi.fn(),stopPropagation:vi.fn()});
 input.props.onKeyDown(event('Enter',true));expect(onAction).not.toHaveBeenCalled();
 input.props.onKeyDown(event('Enter',false,true));expect(onAction).toHaveBeenLastCalledWith({kind:'find',tabId:'t2',text:'needle',forward:false});
 input.props.onKeyDown(event('Escape'));expect(onClose).toHaveBeenCalledOnce();
 expect(tree.props.style.height).toBe(44);
 const absent=BrowserFindControls({tabId:null,text:'needle',onText:vi.fn(),onAction,onClose});expect(controls(absent,'input')[0].props.disabled).toBe(true);
});
it('site policy controls are disabled while its command is pending',()=>{
 const tree=BrowserSiteControls({origin:'https://example.com',pending:true,onAction:vi.fn()});
 expect(controls(tree,'select').every(n=>n.props.disabled)).toBe(true);
});

it('workspace naming never saves until the explicit save button, with exact restore/delete IDs',()=>{
 const onAction=vi.fn(),onName=vi.fn();const tree=BrowserWorkspaceControls({workspaces:[{id:'w1',name:'Research',at:1,tabs:[],activeUrl:null}],name:'  Today  ',onName,onAction});
 controls(tree,'input')[0].props.onChange({target:{value:'draft'}});expect(onAction).not.toHaveBeenCalled();
 const buttons=controls(tree,'button');expect(buttons.every(n=>n.props.type==='button')).toBe(true);
 buttons[0].props.onClick();expect(onAction).toHaveBeenLastCalledWith({kind:'save-workspace',name:'Today'});
 buttons[1].props.onClick();expect(onAction).toHaveBeenLastCalledWith({kind:'restore-workspace',id:'w1'});
 buttons[2].props.onClick();expect(onAction).toHaveBeenLastCalledWith({kind:'delete-workspace',id:'w1'});
});
it('site panel refuses non-origin, credential and non-web bindings',()=>{
 for(const origin of ['https://example.com/path','https://user:pass@example.com','file:///x','javascript:alert(1)'])expect(controls(BrowserSiteControls({origin,onAction:vi.fn()}),'select')).toHaveLength(0);
});
it('IME composition cannot trigger find through form submit',()=>{
 const onAction=vi.fn();const composition={current:false};const tree=BrowserFindControls({tabId:'t1',text:'x',onText:vi.fn(),onAction,onClose:vi.fn(),composition});
 const input=controls(tree,'input')[0];input.props.onCompositionStart();tree.props.onSubmit({preventDefault:vi.fn()});expect(onAction).not.toHaveBeenCalled();
 input.props.onCompositionEnd();tree.props.onSubmit({preventDefault:vi.fn()});expect(onAction).toHaveBeenCalledOnce();
});

it('reflects allow/allow defaults and resets an override to those exact defaults',()=>{
 const onAction=vi.fn();
 const fallback=BrowserSiteControls({origin:'https://example.com',onAction});
 expect(controls(fallback,'select').map(n=>n.props.value)).toEqual(['allow','allow']);
 const overridden=BrowserSiteControls({origin:'https://example.com',rule:{origin:'https://example.com',agent:'block',downloads:'ask'},onAction});
 controls(overridden,'button')[0].props.onClick();
 expect(onAction).toHaveBeenCalledWith({kind:'site',origin:'https://example.com',agent:'allow',downloads:'allow'});
});
it('bounds workspace and find commands to the shared IPC limits',()=>{
 const onAction=vi.fn();const workspace=BrowserWorkspaceControls({workspaces:[],name:'x'.repeat(80),onName:vi.fn(),onAction});
 expect(controls(workspace,'input')[0].props.maxLength).toBe(120);
 controls(workspace,'button')[0].props.onClick();expect(onAction.mock.calls[0]![0].name).toHaveLength(60);
 const find=BrowserFindControls({tabId:'t1',text:'x'.repeat(1000),onText:vi.fn(),onAction,onClose:vi.fn()});
 expect(controls(find,'input')[0].props.maxLength).toBe(200);
 find.props.onSubmit({preventDefault:vi.fn()});expect(onAction.mock.calls[1]![0].text).toHaveLength(200);
});

it('allows 60 astral code points without cutting a surrogate pair, matching host workspace bounds',()=>{
 const onAction=vi.fn(),onName=vi.fn();const tree=BrowserWorkspaceControls({workspaces:[],name:'😀'.repeat(61),onName,onAction});
 const input=controls(tree,'input')[0];expect(input.props.maxLength).toBe(120);
 input.props.onChange({target:{value:'😀'.repeat(61)}});expect(onName).toHaveBeenCalledWith('😀'.repeat(60));
 controls(tree,'button')[0].props.onClick();const name=onAction.mock.calls[0]![0].name;
 expect(Array.from(name)).toHaveLength(60);expect(name).toHaveLength(120);expect(name).toBe('😀'.repeat(60));
});

it('fits the 880x560 stacked browser allocation and scrolls lower panel controls, including with find open',()=>{
 const tree=BrowserLibraryFrame({header:<button>Close</button>,children:<><div style={{height:300}}>Rows</div><button>Last site control</button></>,onClose:vi.fn()});
 const section=tree.props.style;const [header,body]=tree.props.children;
 // One-dimensional flex fixture: actual pane allocation 253, fixed chrome 132.
 // With a zero-basis native stage and this panel as the only shrinking item,
 // flex-shrink must absorb the deficit; the former 256px min/shrink-0 cannot.
 for(const findHeight of [0,44]){
  const available=253-132-findHeight;
  expect(section.flex).toBe('0 1 256px');expect(section.minHeight).toBe(0);
  const used=Math.max(section.minHeight,Math.min(section.height,section.maxHeight,available));
  expect(used).toBe(available);expect(used).toBeGreaterThan(header.props.style.height);
  const scrollport=used-header.props.style.height;
  expect(scrollport).toBeGreaterThan(0);expect(scrollport).toBeLessThan(300);
  expect(body.props.style).toMatchObject({minHeight:0,flex:'1 1 0px',overflowY:'auto'});
  expect(nodes(body).some(n=>n.type==='button'&&n.props.children==='Last site control')).toBe(true);
 }
 expect(header.props.style).toMatchObject({flexShrink:0,overflowX:'auto'});
 expect(section.maxHeight).toBe(256); // roomy panes retain the original preferred cap
});
