/** Explicit opt-in: verified staged releases only; never use the user add-on store. */
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,statSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {deflateSync} from 'node:zlib';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {Roots} from '@vunemi/files';
import type {ToolContext,ToolDef} from '@vunemi/agent-core';
import type {AddonId} from '../../src/main/addons/catalog.js';
import {createEngines} from '../../src/main/addons/jobs.js';
import {runSandboxed} from '../../src/main/addons/sandbox.js';
import {documentTools} from '../../src/main/addons/tools/documents.js';
import {sheetTools} from '../../src/main/addons/tools/sheets.js';
import {slideTools} from '../../src/main/addons/tools/slides.js';
import {drawingTools} from '../../src/main/addons/tools/drawing.js';
import {pdfTools} from '../../src/main/addons/tools/pdf.js';
import {photoTools} from '../../src/main/addons/tools/photo.js';
import {videoTools} from '../../src/main/addons/tools/video.js';
type Staged={id:AddonId;tag:string;binary:string;engineDir:string;signature:string;team:string;sha256:string;name:string};
const enabled=process.env.ADDON_REFRESH_ROOT;
let base:string,tools:Map<string,ToolDef>,staged:Staged[];
const records:{engine:string;ok:boolean;detail?:string}[]=[];
const ctx=():ToolContext=>({signal:new AbortController().signal,handoff:async()=>true,offerUndo:()=>{},attach:()=>{}});
async function call(name:string,a:Record<string,unknown>){return String(await tools.get(name)!.run(a,ctx()));}
function made(name:string){const file=join(base,name);expect(statSync(file).size).toBeGreaterThan(0);return file;}
function xml(name:string,part:string){return execFileSync('/usr/bin/unzip',['-p',made(name),part],{encoding:'utf8'});}
async function check(engine:string,work:()=>Promise<void>){try{await work();records.push({engine,ok:true});}catch(e){records.push({engine,ok:false,detail:String(e)});throw e;}}
function png(){
 function crc(b:Buffer){let c=0xffffffff;for(const v of b){c^=v;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;}
 function chunk(type:string,data:Buffer){const t=Buffer.from(type),size=Buffer.alloc(4),sum=Buffer.alloc(4);size.writeUInt32BE(data.length);sum.writeUInt32BE(crc(Buffer.concat([t,data])));return Buffer.concat([size,t,data,sum]);}
 const header=Buffer.alloc(13);header.writeUInt32BE(64,0);header.writeUInt32BE(48,4);header[8]=8;header[9]=2;
 const pixels=Buffer.alloc((64*3+1)*48);for(let y=0;y<48;y++)for(let x=0;x<64;x++){const i=y*193+1+x*3;pixels[i]=220;pixels[i+1]=100;pixels[i+2]=40;}
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}
describe.skipIf(!enabled||process.platform!=='darwin')('verified staged add-on refresh — production sandbox/tools',()=>{
 beforeAll(()=>{
  const root=resolve(enabled!);if(root.includes('Application Support'))throw Error('Staging root only');
  staged=JSON.parse(readFileSync(join(root,'staged-verified.json'),'utf8')) as Staged[];
  expect(staged).toHaveLength(7);
  for(const a of staged){expect(a.team).toBe('DJ6XS33FX8');expect(a.signature).toBe('strict PASS');expect(resolve(a.binary).startsWith(root+'/unpacked/')).toBe(true);}
  base=mkdtempSync(join(root,'compat-'));writeFileSync(join(root,'evidence','compat-output-root.txt'),base+'\n');
  const find=(id:AddonId)=>staged.find(a=>a.id===id)!;
  const engines=createEngines({home:homedir(),jobsDir:join(base,'.jobs'),addons:{binary:id=>find(id).binary,engineDir:id=>find(id).engineDir}});
  const deps={engines,roots:new Roots([base]),shotDir:join(base,'.shots'),backupDir:join(base,'.backups')};
  tools=new Map([...documentTools(deps,{paper:()=> 'A4'}),...sheetTools(deps),...slideTools(deps),...drawingTools(deps),...pdfTools(deps),...photoTools(deps),...videoTools(deps)].map(t=>[t.name,t]));
  writeFileSync(join(base,'synthetic.png'),png());
 });
 afterAll(()=>{
  if(!base)return;
  const outputs=readdirSync(base).filter(n=>statSync(join(base,n)).isFile()).map(name=>{const b=readFileSync(join(base,name));return {name,bytes:b.length,sha256:createHash('sha256').update(b).digest('hex')};});
  writeFileSync(join(resolve(enabled!),'evidence','compat-results.json'),JSON.stringify({base,records,outputs},null,2)+'\n');
 });
 it('all seven exact versions and help work without network or user data',async()=>{
  for(const a of staged){const job=mkdtempSync(join(base,'contract-'));for(const args of [['--version'],['--help']]){
   const r=await runSandboxed(a.binary,args,{home:homedir(),job,engineDir:a.engineDir});expect(r.code,a.id+args[0]+r.stderr).toBe(0);
   if(args[0]==='--version')expect(r.stdout).toContain(a.tag.slice(1));else expect(r.stdout.toLowerCase()).toMatch(/cli|usage/);
  }}
 },180000);
 it('Word: DOCX table, replacement stdout, readback, PDF conversion',()=>check('documents',async()=>{
  await call('document_make',{path:join(base,'report.docx'),markdown:'# Refresh audit\n\nThe budget is 100.\n\n| Team | Amount |\n|---|---|\n| A | 100 |\n'});
  expect(xml('report.docx','word/document.xml')).toContain('w:tbl');
  await call('document_edit',{path:join(base,'report.docx'),out:join(base,'revised.docx'),replace:[{find:'100',with:'200'}]});
  expect(await call('document_read',{path:join(base,'revised.docx')})).toContain('200');
  await call('document_convert',{path:join(base,'revised.docx'),out:join(base,'report.pdf')});expect(readFileSync(made('report.pdf')).subarray(0,4).toString()).toBe('%PDF');
 }),180000);
 it('Grid: JSONL generation, chart and formula persistence in XLSX',()=>check('sheets',async()=>{
  await call('sheet_make',{path:join(base,'grid.xlsx'),rows:[['Team','Amount'],['A',10],['B',20],['Total','=SUM(B2:B3)']],chart:{range:'A1:B3',type:'column',title:'Refresh'}});
  expect(xml('grid.xlsx','xl/worksheets/sheet1.xml')).toContain('SUM(B2:B3)');
  expect(execFileSync('/usr/bin/unzip',['-l',made('grid.xlsx')],{encoding:'utf8'})).toContain('xl/charts/chart1.xml');
 }),180000);
 it('Deck: PPTX title/body/notes, render and inspect readback',()=>check('slides',async()=>{
  await call('slides_make',{path:join(base,'deck.pptx'),slides:[{title:'Refresh QA',body:['First item','Second item'],notes:'Synthetic notes'}]});
  expect(xml('deck.pptx','ppt/slides/slide1.xml')).toContain('Refresh QA');
  expect(await call('slides_read',{path:join(base,'deck.pptx')})).toContain('Refresh QA');
 }),180000);
 it('Vector: SVG conversion produces PNG/PDF/SVG',()=>check('drawing',async()=>{
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80" fill="#f7941d"/></svg>';
  for(const ext of ['png','pdf','svg']){await call('image_draw',{path:join(base,`drawing.${ext}`),svg});made(`drawing.${ext}`);}
 }),180000);
 it('PDF: image script, combine, extract, rotate, form inspection',()=>check('pdf',async()=>{
  await call('pdf_from_images',{paths:[join(base,'synthetic.png'),join(base,'synthetic.png')],out:join(base,'pictures.pdf')});
  await call('pdf_combine',{paths:[join(base,'pictures.pdf'),join(base,'pictures.pdf')],out:join(base,'combined.pdf')});
  await call('pdf_extract',{path:join(base,'combined.pdf'),pages:'1,3',out:join(base,'extracted.pdf')});
  await call('pdf_rotate',{path:join(base,'extracted.pdf'),degrees:90,pages:'1',out:join(base,'rotated.pdf')});
  expect(await call('pdf_form',{path:join(base,'rotated.pdf')})).toBeTruthy();made('rotated.pdf');
 }),180000);
 it('Photo: compact JSON, crop/rotate/resize/tone and JPEG/WebP conversion',()=>check('photo',async()=>{
  await call('photo_edit',{path:join(base,'synthetic.png'),out:join(base,'edited.jpg'),crop:{ratio:'1:1'},rotate:90,resize:{width:120},auto:true,brightness:10,sharpen:true});
  expect(execFileSync('/usr/bin/sips',['-g','pixelWidth','-g','pixelHeight',made('edited.jpg')],{encoding:'utf8'})).toContain('pixelWidth: 120');
  await call('photo_edit',{path:join(base,'synthetic.png'),out:join(base,'converted.webp')});made('converted.webp');
 }),180000);
 it('Film: synthetic media probe, timeline script, title/caption, MP4 export',()=>check('video',async()=>{
  const ffmpeg='/opt/homebrew/bin/ffmpeg';expect(existsSync(ffmpeg)).toBe(true);
  for(const [name,colour] of [['a.mp4','orange'],['b.mp4','navy']])execFileSync(ffmpeg,['-v','error','-f','lavfi','-i',`color=c=${colour}:s=160x120:d=1:r=24`,'-f','lavfi','-i','sine=frequency=440:duration=1','-shortest','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',join(base,name!)]);
  expect(await call('video_info',{path:join(base,'a.mp4')})).toContain('160');
  await call('video_make',{out:join(base,'made.mp4'),clips:[{path:join(base,'a.mp4')},{path:join(base,'b.mp4')}],fade:true,titles:[{text:'QA',at:0,seconds:0.5}],captions:[{text:'Synthetic',at:0.5,seconds:0.5}]});
  made('made.mp4');expect(await call('video_info',{path:join(base,'made.mp4')})).toContain('160');
 }),300000);
});
