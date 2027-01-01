// One speculative decode per Talk turn. It has no authority to launch anything.
// The final clip must match every byte, the conversation and the language.
export class CommandSpeech {
  private pending?: {key:string; wav:Buffer; result:Promise<string>; until:number};
  constructor(private decode:(wav:Buffer)=>Promise<string>,private now=()=>performance.now()) {}
  clear() { this.pending=undefined; }
  preview(key:string,wav:Buffer) {
    if (!wav.length || wav.length>192044 || this.pending) return;
    const result=this.decode(wav);
    const entry={key,wav,result,until:this.now()+5000};
    this.pending=entry;
    const clear=()=>{if(this.pending===entry)this.clear();};
    result.catch(clear);
    setTimeout(clear,5000).unref?.();
  }
  final(key:string,wav:Buffer) {
    const entry=this.pending;
    this.clear();
    if(entry && entry.key===key && this.now()<entry.until && entry.wav.equals(wav))return entry.result;
    return this.decode(wav);
  }
}
