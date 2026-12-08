import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import {createRequire} from 'node:module';
const {ordinary}=createRequire(import.meta.url)('../runtime/lab/policy.cjs');
const source=await readFile(new URL('../runtime/lab/shell.js',import.meta.url),'utf8');
function shell(){
 const calls=[],elements=new Map();let validity='',reports=0,prevented=0;
 for(const id of ['new','back','forward','reload','address','url'])elements.set(id,{});
 Object.assign(elements.get('url'),{value:'',setCustomValidity:value=>{validity=value;},reportValidity:()=>{reports++;}});
 runInNewContext(source,{URL,document:{getElementById:id=>elements.get(id)},window:{lab:{command:c=>calls.push({...c}),state:()=>{}}}});
 calls.length=0;
 return {submit(value){elements.get('url').value=value;elements.get('address').onsubmit({preventDefault:()=>{prevented++;}});},edit(){elements.get('url').oninput({target:elements.get('url')});},calls,get validity(){return validity;},get reports(){return reports;},get prevented(){return prevented;}};
}
for(const [input,want] of [
 ['www.gmail.com','https://www.gmail.com/'],
 ['example.com/mail/inbox?view=all#today','https://example.com/mail/inbox?view=all#today'],
 ['  www.gmail.com  ','https://www.gmail.com/'],
 ['\t https://example.com/a%20b \n','https://example.com/a%20b'],
 ['http://example.com/path','http://example.com/path'],
 ['https://example.com/path','https://example.com/path'],
 ['HTTPS://EXAMPLE.COM/path','https://example.com/path'],
 ['example.com:8443/path','https://example.com:8443/path'],
 ['localhost:8080/test','https://localhost:8080/test'],
 ['127.0.0.1:8080/test','https://127.0.0.1:8080/test'],
 ['bücher.de/path','https://xn--bcher-kva.de/path']
])test(`human address ${JSON.stringify(input)} navigates to ${want}`,()=>{
 const ui=shell();ui.submit(input);assert.deepEqual(ui.calls,[{action:'navigate',url:want}]);assert.equal(ui.validity,'');assert.equal(ui.reports,0);assert.equal(ui.prevented,1);
});
for(const input of ['', '   ','javascript:alert(1)','javascript:123','data:text/html,hello','file:///tmp/a','about:blank','ftp://example.com','vunemi:login','https://','https:example.com','//example.com','/path','example.com/a b','https://exa\nmple.com','https://example.com/\tpath','example.com/\u0000x','https://example.com\\@evil.test','name@example.com','https://user:password@example.com'])test(`human address ${JSON.stringify(input)} does not navigate`,()=>{
 const ui=shell();ui.submit(input);assert.deepEqual(ui.calls,[]);assert.notEqual(ui.validity,'');assert.equal(ui.reports,1);ui.edit();assert.equal(ui.validity,'');
});
test('page navigation and popup policy still requires an explicit HTTP(S) URL',()=>{
 for(const input of ['www.gmail.com','example.com/path','//example.com','javascript:alert(1)','ftp://example.com'])assert.equal(ordinary(input),false);
 for(const input of ['http://example.com','https://www.gmail.com'])assert.equal(ordinary(input),true);
});
