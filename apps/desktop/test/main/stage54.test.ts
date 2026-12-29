import {it,expect} from "vitest";
import {prefersSoloResearch} from "../../src/main/preference-memory.js";
import type {PreferenceRow} from "../../src/shared/ipc.js";
const p="vunemi:qwen-35b",w="vunemi:gemma-3-4b-it";
const solo:PreferenceRow={primary:p,workers:[],target:"work",task:"research",up:3,down:0};
const team:PreferenceRow={...solo,workers:[w],up:1,down:2};
it("compares only observed work votes for the eligible research pair",()=>{
 const choose=(a:PreferenceRow,b=team)=>prefersSoloResearch([a,b],p,w);
 expect(choose(solo)).toBe(true);
 expect(choose({...solo,up:2})).toBe(false);
 expect(choose({...solo,target:"answer"})).toBe(false);
 expect(choose({...solo,task:"files"})).toBe(false);
 expect(choose(solo,{...team,workers:[w,"vunemi:other"]})).toBe(false);
 expect(choose(solo,{...team,primary:"vunemi:other"})).toBe(false);
 expect(choose(solo,{...team,up:3,down:0})).toBe(false);
 expect(choose(solo,{...team,down:NaN})).toBe(false);
});
