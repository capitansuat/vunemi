import {closeSync,constants,lstatSync,fstatSync,openSync,readFileSync,unlinkSync,writeFileSync} from "node:fs";
import {createCipheriv,createDecipheriv,randomBytes,createHash} from "node:crypto";
import type {AgentEvent} from "@vunemi/agent-core";

const processKey=randomBytes(32);
const limit=80*1024*1024;
const digest=(value:string)=>createHash("sha256").update(value).digest("hex");

// One private, bounded recovery file. A cache miss must never prevent a normal read.
// The files connector still resolves roots, checks permissions and verifies the CSV.
export class TableJournal {
  private owner="";
  private run="";
  private bytes=0;
  private sources=new Set<string>();
  private saved=new Map<string,string>();
  private secret?:Promise<Buffer>;
  constructor(private file:string,private key:()=>Promise<Buffer>=async()=>processKey){
    try{
      const stat=lstatSync(file);
      if(stat.mtimeMs<Date.now()-86400000 || !stat.isFile() || stat.size>limit)this.clear();
      else {
        const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW);
        try{if(!readFileSync(fd,"utf8").startsWith("v2 "))this.clear();}finally{closeSync(fd);}
      }
    }catch{/* no pending recovery */}
  }

  observe(e:AgentEvent,session:string){
    if(e.type==="run.started"){
      this.run=e.runId;
      this.secret=undefined;
      this.owner=digest(JSON.stringify([session,e.taskId??e.runId]));
      this.sources.clear();
      this.saved.clear();
      this.bytes=0;
      if(e.taskId)this.restore();
      return;
    }
    if(e.runId!==this.run)return;
    if(e.type==="tool.proposed" && e.batchSourceRead && e.tool==="files_read")
      this.sources.add(e.callId);
    if(e.type==="tool.finished")this.sources.delete(e.callId);
    if(e.type==="tool.proposed" && e.tool==="files_write" && this.bytes)this.clear();
    if(e.type==="run.finished"){
      if(e.status!=="stopped" && this.bytes)this.clear();
      this.run="";
      this.saved.clear();
      this.sources.clear();
    }
  }
  private clear(){
    this.saved.clear();
    this.bytes=0;
    try{unlinkSync(this.file);}catch{/* optional cache */}
  }
  private restore(){
    try{
      const fd=openSync(this.file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        const stat=fstatSync(fd);
        if(!stat.isFile() || stat.size>limit || Date.now()-stat.mtimeMs>86400000)return;
        const [owner,...lines]=readFileSync(fd,"utf8").split("\n");
        if(owner!=="v2 "+this.owner)return;
        this.bytes=stat.size;
        for(const line of lines){
          const [key,data]=line.split(" ");
          if(key && data)this.saved.set(key,data);
        }
      }finally{closeSync(fd);}
    }catch{/* missing or interrupted journal */}
  }

  async read(run:string,id:string,key:string,load:()=>Promise<Uint8Array>){
    if(!this.run || run!==this.run || !this.sources.has(id))return load();
    const version=digest(key);
    const secret=await (this.secret??=this.key().catch(()=>processKey));
    if(secret.length!==32 || this.run!==run)return load();
    const binding=Buffer.from(this.owner+version);
    const previous=this.saved.get(version);
    if(previous){
      try{
        const packed=Buffer.from(previous,"base64");
        const cipher=createDecipheriv("aes-256-gcm",secret,packed.subarray(0,12));
        cipher.setAAD(binding);
        cipher.setAuthTag(packed.subarray(12,28));
        return Buffer.concat([cipher.update(packed.subarray(28)),cipher.final()]);
      }catch{this.saved.delete(version);}
    }
    const value=await load();
    if(run!==this.run || !this.sources.has(id) || !value.length || value.length>65536)return value;
    const nonce=randomBytes(12);
    const cipher=createCipheriv("aes-256-gcm",secret,nonce);
    cipher.setAAD(binding);
    const encrypted=Buffer.concat([cipher.update(value),cipher.final()]);
    const data=Buffer.concat([nonce,cipher.getAuthTag(),encrypted]).toString("base64");
    const line=(this.bytes?"":"v2 "+this.owner)+"\n"+version+" "+data;
    if(this.bytes+line.length>limit)return value;
    try{
      if(!this.bytes)this.clear();
      const flags=constants.O_WRONLY|constants.O_NOFOLLOW|(this.bytes?constants.O_APPEND:constants.O_CREAT|constants.O_EXCL);
      const fd=openSync(this.file,flags,0o600);
      try{writeFileSync(fd,line);this.bytes+=line.length;}finally{closeSync(fd);}
    }catch{/* fall back to fresh inputs */}
    return value;
  }
}
