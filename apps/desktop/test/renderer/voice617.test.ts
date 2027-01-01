import {it,expect,vi} from 'vitest';
vi.hoisted(()=>vi.stubGlobal('localStorage',{getItem:()=>null,setItem:()=>{}}));
const mic = vi.hoisted(()=>({end:()=>{}}));
vi.mock('../../src/renderer/src/lib/audio.js',async importOriginal=>({
 ...await importOriginal<object>(),earcon:vi.fn(),record:async(opts:{onSilence:()=>void})=>{mic.end=opts.onSilence;return {stop:async()=>new Uint8Array([1]),cancel:vi.fn(),snapshot:()=>new Uint8Array([1])}}
}));
import {useStore} from '../../src/renderer/src/store.js';
it.each([true,false])('sends the final transcript only to its original chat (changed %s)',async changed=>{
 let done!:(text:string)=>void;
 const transcribe=vi.fn(()=>new Promise<string>(r=>{done=r}));
 vi.stubGlobal('window',{vunemi:{stopSpeaking:async()=>{},requestMic:async()=>true,transcribe}});
 const send=vi.fn();
 const select=(current:string)=>useStore.setState({sessions:{...useStore.getState().sessions,current},send});
 select("first");
 await useStore.getState().listen();
 const finish=useStore.getState().finishListening(true);
 await vi.waitFor(()=>expect(transcribe).toHaveBeenCalledOnce());
 if(changed){select("second");select("first");}
 done("Open Calculator.");
 await finish;
 expect(send).toHaveBeenCalledTimes(changed?0:1);
 if(!changed)expect(send).toHaveBeenCalledWith("Open Calculator.");
 expect(useStore.getState().voice.state).toBe("off");
});

it.each([
 ["Open Calculator.",true,"Calculator"],
 ["Hesap makinesini aç.",true,"Calculator"],
 ["Open Safari",true,"Safari"],
 ["Open Calculator and save my file",true,null],
 ["Open Calendar",false,null],
 ["Open /tmp/Bad.app",true,null],
] as const)("handles the final utterance without sending a chat message (%s %s)",async(goal,enabled,result)=>{
 const launchSpokenApp=vi.fn(async()=>result);
 vi.stubGlobal("window",{vunemi:{requestMic:async()=>true,stopSpeaking:async()=>{},transcribe:async()=>goal,launchSpokenApp}});
 const send=vi.fn(async()=>{});
 useStore.setState({view:"chat",model:"vunemi:qwen",running:false,pendingStart:null,send,dictated:null,voiceApps:enabled});
 await useStore.getState().listen(enabled);
 if(enabled){mic.end();mic.end();}else await useStore.getState().finishListening(false);
 await vi.waitFor(()=>expect(useStore.getState().voice.state).toBe("off"));
 expect(send).not.toHaveBeenCalled();
 expect(useStore.getState().voiceReceipt).toBe(result);
 expect(useStore.getState().dictated).toBe(result?null:goal);
 if(result)expect(launchSpokenApp).toHaveBeenCalledOnce();
 if(!enabled)expect(launchSpokenApp).not.toHaveBeenCalled();
});

it("reserves the first 3 seconds for a short command and resumes previews on longer speech", async () => {
  vi.useFakeTimers();
  const requestMic = vi.fn(async () => true);
  const transcribe = vi.fn(async () => "Open Calculator");
  vi.stubGlobal("window", { vunemi: { requestMic, transcribe, stopSpeaking: async () => {} } });
  try {
    useStore.setState({ running: false, pendingStart: null, voiceApps: true });
    await useStore.getState().listen(true);
    expect(requestMic).toHaveBeenCalledWith(true);
    await vi.advanceTimersByTimeAsync(2999);
    expect(transcribe).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(transcribe).toHaveBeenCalledOnce();
  } finally {
    useStore.getState().cancelListening();
    vi.useRealTimers();
  }
});
