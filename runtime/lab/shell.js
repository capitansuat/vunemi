const command=c=>window.lab.command(c);
for(const action of ['new','back','forward','reload'])document.getElementById(action).onclick=()=>command({action});
// Only the human address field supplies a missing scheme. Page/popup guards stay strict.
function addressURL(value){
 const text=value.trim();
 if(!text||/[\s\u0000-\u001f\u007f\\]/u.test(text)||text.startsWith('/'))throw Error();
 const explicit=/^https?:\/\//i.test(text);
 const hostPort=/^(?:localhost|(?:[a-z0-9-]+\.)+[a-z0-9-]+):\d+(?:[/?#]|$)/i.test(text);
 if(!explicit&&/^[a-z][a-z0-9+.-]*:/i.test(text)&&!hostPort)throw Error();
 const url=new URL(explicit?text:`https://${text}`);
 if(!['http:','https:'].includes(url.protocol)||!url.hostname||url.username||url.password)throw Error();
 return url.href;
}
document.getElementById('address').onsubmit=e=>{e.preventDefault();const input=document.getElementById('url');try{command({action:'navigate',url:addressURL(input.value)});input.setCustomValidity('');}catch{input.setCustomValidity('Enter a website address (for example, www.gmail.com) or an HTTP/HTTPS URL');input.reportValidity();}};
document.getElementById('url').oninput=e=>e.target.setCustomValidity('');
window.lab.state(s=>{
 const tabs=document.getElementById('tabs');tabs.replaceChildren();
 for(const t of s.tabs){const b=document.createElement('button');b.textContent=(t.id===s.active?'● ':'')+t.title.slice(0,60);b.onclick=()=>command({action:'select',id:t.id});tabs.append(b);const x=document.createElement('button');x.textContent='×';x.setAttribute('aria-label','Close tab');x.onclick=()=>command({action:'close',id:t.id});tabs.append(x);}
 if(document.activeElement.id!=='url')document.getElementById('url').value=s.tabs.find(t=>t.id===s.active)?.url||'';
 const box=document.getElementById('permissions');box.replaceChildren();
 if(!s.requests.length)box.textContent='Permission checks and device access default to deny. Downloads blocked.';
 for(const p of s.requests){const row=document.createElement('div');row.textContent=`Tab ${p.tab}: ${p.origin} requests ${p.permission} `;for(const allow of [false,true]){const b=document.createElement('button');b.textContent=allow?'Allow once':'Deny';b.onclick=()=>command({action:'permission',id:p.id,allow});row.append(b);}box.append(row);}
});command({action:'state'});
