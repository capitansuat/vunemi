import {it, expect, vi} from "vitest";
import type {BrowserWindow,IpcMainInvokeEvent} from "electron";
import {writeAnswerClipboard} from "../../src/main/answer-copy.js";

const mainFrame = {};
const webContents = {mainFrame};
const win = {webContents,isDestroyed:()=>false} as unknown as BrowserWindow;
const event = {sender:webContents,senderFrame:mainFrame} as unknown as IpcMainInvokeEvent;

it("passes plain text, Unicode, indentation and newlines unchanged",()=>{
  const write = vi.fn();
  const text = "  Türkçe 🏆\n日本語\n  **not HTML** ";
  writeAnswerClipboard(win,event,text,write);
  expect(write).toHaveBeenCalledExactlyOnceWith(text);
});
it("rejects other windows, subframes and invalid payloads",()=>{
  const write = vi.fn();
  for(const e of [{sender:{}},{senderFrame:{}},{senderFrame:null}])
    expect(()=>writeAnswerClipboard(win,{...event,...e} as IpcMainInvokeEvent,"x",write)).toThrow();
  for(const value of [null,{},123,"","a\0b","x".repeat(8*1024**2+1)])
    expect(()=>writeAnswerClipboard(win,event,value,write)).toThrow();
  expect(()=>writeAnswerClipboard(null,event,"x",write)).toThrow();
  expect(write).not.toHaveBeenCalled();
});
it("propagates native errors",()=>{
  expect(()=>writeAnswerClipboard(win,event,"x",()=>{throw new Error("denied")})).toThrow("denied");
});
