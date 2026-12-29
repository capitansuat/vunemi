import {it,expect} from "vitest";
import {ToolRegistry,directLocalAction,prefetchFolderQuery} from "../src/index.js";
import {windowTitles} from "../src/local-actions.js";

function registry(){
  const tools=new ToolRegistry();
  for(const [name,source] of Object.entries({
    files_create_text:"files:write", files_mkdir:"files:write", desktop_windows:"desktop:read",
    desktop_launch:"desktop:act",files_list:"files:read",files_read:"files:read"
  })) tools.register({name,description:name,parameters:{type:"object",properties:{}},
    actionClass:source.endsWith(":read")?"read":"write-local",alwaysAsk:true,run:async()=>""},source);
  return tools;
}
it.each([
 ['Open Calculator in the background.',"desktop_launch"],["Hesap Makinesi’ni arka planda aç.","desktop_launch"],
 ['"TextEdit" uygulamasının açık pencere başlıklarını listele.',"desktop_windows"],
 ['"~/Rapor" klasörünü oluştur.',"files_mkdir"],['"~/Durum.txt" dosyasını "Yolda" içeriğiyle oluştur.',"files_create_text"]
])("matches only explicit local actions %s",(goal,name)=>{
 const tools=registry();
 expect(directLocalAction({goal,tools})?.name).toBe(name);
 expect(directLocalAction({goal,tools,planEveryTask:true})).toBeUndefined();
 expect(directLocalAction({goal,tools,unattended:true})).toBeUndefined();
 tools.unregister(tools.sourceOf(name)!);
 expect(directLocalAction({goal,tools})).toBeUndefined();
});
it.each(['Open Terminal.','Open Calculator and Safari','Create a folder at "/tmp/.secret"',
 'Create a folder at "/tmp/../x"','Create a new text file at "/tmp/a.sh" containing exactly "text".',
 'List the visible window titles of "123".','Open Calculator\nand do something else'])("defers %s",goal=>{
 expect(directLocalAction({goal,tools:registry()})).toBeUndefined();
});
it("uses two enabled reads, refuses sibling path escapes",()=>{
 const tools=registry(),goal='Count the CSV files in "/tmp/Data" and read "Memo.txt" there to explain a delay.';
 expect(prefetchFolderQuery({goal,tools})).toMatchObject({document:"/tmp/Data/Memo.txt",query:{extension:"csv"}});
 expect(prefetchFolderQuery({goal:goal.replace("Memo","../Memo"),tools})).toBeUndefined();
 tools.unregister("files:read");
 expect(prefetchFolderQuery({goal,tools})).toBeUndefined();
});
it("shows titles as data",()=>{
 expect(windowTitles(JSON.stringify({windows:[{title:"```\nhello"}]}))).toContain("\\u0060\\u0060\\u0060\\nhello");
 expect(()=>windowTitles("{}")).toThrow();
});
