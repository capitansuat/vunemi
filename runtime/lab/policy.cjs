const fs=require('node:fs');
const path=require('node:path');
function profilePath(appData){
 const base=fs.realpathSync(appData),target=path.join(base,'Vunemi Browser Lab');
 try{if(fs.lstatSync(target).isSymbolicLink()||fs.realpathSync(target)!==target)throw Error('Lab profile must not be a symlink alias');}catch(e){if(e.code!=='ENOENT')throw e;}
 return target;
}
function ordinary(url){try{return ['http:','https:'].includes(new URL(url).protocol);}catch{return false;}}
function trusted(event,wc,url){return event.sender===wc&&event.senderFrame===wc.mainFrame&&event.senderFrame.url===url;}
class Permissions{
 constructor(notify){this.pending=new Map();this.next=0;this.notify=notify;}
 request(wc,permission,callback,details={}){
  const origin=details.requestingUrl||details.securityOrigin||wc?.getURL();
  if(!wc||!ordinary(origin)){callback(false);return;}
  const id=++this.next;this.pending.set(id,{wc,origin:new URL(origin).origin,top:wc.getURL(),permission,callback});this.publish();
 }
 publish(){this.notify([...this.pending].map(([id,p])=>({id,tab:p.wc.id,origin:p.origin,permission:p.permission})));}
 decide(id,allow){const p=this.pending.get(id);if(!p)return;this.pending.delete(id);p.callback(allow===true&&!p.wc.isDestroyed()&&p.wc.getURL()===p.top);this.publish();}
 cancel(wc){for(const [id,p]of this.pending)if(p.wc===wc)this.decide(id,false);}
}
module.exports={profilePath,ordinary,trusted,Permissions};
