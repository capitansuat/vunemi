import {expect,it} from "vitest";
import {exactVoiceBundle} from "../src/scheduled-apps.js";
import {spokenAppName} from "@vunemi/agent-core";
it.each(["Open Safari","Safari’yi aç","Öffne Safari","Ouvre Safari","Abre Safari","Apri Safari","Abra Safari","Открой Safari","打开Safari","Safariを開いて","Safari를 열어 줘"])("extracts %s",phrase=>expect(spokenAppName(phrase)).toBe("Safari"));
it.each(["open /tmp/test.app","open https://foo.test","open --args","open X; open Y","open X\nopen Y","Open Calculator?"])("ignores %s",phrase=>expect(spokenAppName(phrase)).toBeUndefined());
it.skipIf(process.platform!=="darwin")("requires a unique permitted installed bundle",async()=>{
 expect(await exactVoiceBundle("Calculator")).toMatchObject({bundleId:"com.apple.calculator"});
 expect(await exactVoiceBundle("Calculator",["/System/Applications","/System/Applications"])).toBeUndefined();
 for(const name of ["Terminal","System Settings","Calculator and open Calendar","Calcul","Vunemi","../Calculator"])expect(await exactVoiceBundle(name)).toBeUndefined();
});
it.skipIf(process.platform !== "darwin")("resolves spoken Apple names only to a unique permitted system app", async () => {
  for (const name of ["Notes", "Clock", "Dictionary"]) {
    const heard = spokenAppName("Open Apple " + name + ".");
    expect(await exactVoiceBundle(heard!)).toMatchObject({name, path: "/System/Applications/" + name + ".app"});
  }
  for (const name of ["Apple Terminal", "Apple Not", "Apple Notes and save", "Apple Google Chrome"]) {
    expect(await exactVoiceBundle(name)).toBeUndefined();
  }
  expect(await exactVoiceBundle("Apple Notes", ["/System/Applications", "/System/Applications"])).toBeUndefined();
});
