import {expect,it} from "vitest";
import {historicalRows,pageReadHint} from "../src/page-observations.js";
import {compactEphemeral} from "../src/agent.js";

const sample = (key: string) => "# Week 19\n\nStandings\n\n| Team | " + key + " | Total |\n| --- | --- | --- |\n| A | 12 | 1135 |";
it.each(["Puan","Points","Punkte","Puntos","Pontos","Punti","Points de jeu","Очки","得点","得分","점수"])("preserves scope and %s", key=>{
  expect(JSON.parse(historicalRows(sample(key)))).toEqual([["# Week 19","Standings"],[["Team","A"],[key,"12"],["Total","1135"]]]);
});
it("skips duplicate, ragged and truncated data",()=>{
  expect(historicalRows(sample("Total"))).toBe("");
  expect(historicalRows(sample("Pts").slice(0,-3))).toBe("");
  expect(historicalRows(sample("Pts"),10)).toBe("");
});
it("keeps two historical tool turns fenced across repeated compaction",()=>{
  const page=(id:string)=>({role:"tool" as const,toolName:"page_read",toolCallId:id,content:sample(id)});
  const set=new Set(["page_read"]);
  const first=compactEphemeral([page("a"),page("b"),page("c")],set);
  const second=compactEphemeral([...first,page("d")],set);
  expect(second[0]!.content).not.toContain("1135");
  expect(second.filter(m=>m.content.includes('source="historical_rows"'))).toHaveLength(2);
  expect(second[3]).toEqual(page("d"));
});
it("keeps page hints scoped to source and request",()=>{
  const view=(toolName:string,body:string,id=1)=>({role:"tool",toolName,content:"[tab "+id+"] Data — https://example.org/\n"+body});
  const read=view("page_read",sample("A"));
  const describe=view("page_describe","columnheader");
  expect(pageReadHint([read,describe])).toContain("Both");
  expect(pageReadHint([read,view("page_describe","columnheader",2)])).toBeUndefined();
  expect(pageReadHint([read,{role:"user",content:"<user_request>next"},describe])).toBeUndefined();
  const empty=view("page_read","(no visible text)");
  expect(pageReadHint([empty,empty])).toContain("empty");
});

import {pairIssue} from "../src/page-observations.js";
it("detects a switch from an explicit pair to a ranking neighbour",()=>{
  const page="| Name | Total |\n| --- | --- |\n| Red | 312 |\n| Blue | 297 |\n\n- [Red](https://example.org/r) 0 | 0 [Gold](https://example.org/g)";
  const mixed="Red vs Gold.\n\nRed ahead of Blue 312 – 297";
  expect(pairIssue("Red: who leads?",mixed,page)).toContain("counterparts");
  expect(pairIssue("Red and Blue standings",mixed,page)).toBeUndefined();
  expect(pairIssue("Red: who leads?","Red vs Gold. Status unknown. Red: 312",page)).toBeUndefined();
  expect(pairIssue("Red: who leads?",mixed,page+"\n- [Red](https://example.org/r) 1 | 0 [Teal](https://example.org/t)")).toBeUndefined();
  expect(pairIssue("Red: who leads?",mixed,page.replace("312 |\n","312 |\n\n"))).toBeUndefined();
});
