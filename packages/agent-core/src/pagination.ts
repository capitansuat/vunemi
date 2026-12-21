import type {TaskRecord} from "./tasks.js";

// Only track a cursor contract when the request explicitly calls for exhaustion.
// The provider retains control of the next call. Never dispatch data as instructions.
export class Pagination {
  private pending = new Map<string,string>();
  private retries = 0;
  private readonly exhaustive:boolean;
  constructor(goal:string, prior?:TaskRecord) {
    this.exhaustive = /\buntil\s+(?:the\s+)?next(?:\s+cursor)?\s*(?:is|=+|becomes)\s*null\b|\b(?:all|every)\s+(?:\d+\s+)?(?:pages?|batches|records)\b|(?:tüm|bütün)\s+(?:sayfa|kayıt)|next\s+null\s+olana/iu.test(goal);
    for(const op of prior?.operations ?? []) {
      if(op.status==="completed" && op.actionClass==="read" && op.nextCursorHash!==undefined)
        this.record(op.tool,op.nextCursorHash);
    }
  }
  private record(tool:string,hash:string|null){
    if(hash===null)this.pending.delete(tool);
    else this.pending.set(tool,hash);
  }
  get incomplete(){ return this.pending.size>0; }
  retry(){ return ++this.retries<=2; }

  async observe(tool:string,args:unknown,raw:string):Promise<string|null|undefined>{
    if(!this.exhaustive || !args || typeof args!=="object" || !("cursor" in args))return;
    const cursor=args.cursor;
    if(cursor!==null && typeof cursor!=="string" && typeof cursor!=="number")return;
    let next:unknown;
    try { next=JSON.parse(raw).next; } catch { return; }
    if(next!==null && typeof next!=="string" && typeof next!=="number")return;
    const hash=async(value:unknown)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",
      new TextEncoder().encode(String(value))))).map(b=>b.toString(16).padStart(2,"0")).join("");
    const expected=this.pending.get(tool);
    if(expected && expected!==await hash(cursor))return;
    const digest=next===null ? null : await hash(next);
    if(digest!==expected)this.retries=0;
    this.record(tool,digest);
    return digest;
  }
}
