import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LOCALES, setLocale, getLocale, t, tIn } from "@vunemi/i18n";
import { PreferenceRows, PreferenceMemoryView } from "../../src/renderer/src/components/PreferenceMemoryView.js";
import type { PreferenceRow } from "../../src/shared/ipc.js";

const rows: PreferenceRow[] = (["chat","files","office","general","research","mixed"] as const)
  .map(task=>({task,target:task==="chat"?"answer":"work",primary:"main",workers:task==="chat"?[]:["small"],up:7,down:2}));
for(const {code} of LOCALES) it(`renders localized preference counts for ${code}`,()=>{
  const previous=getLocale();
  try {
    setLocale(code);
    const view=renderToStaticMarkup(<PreferenceMemoryView />);
    const html=renderToStaticMarkup(<PreferenceRows rows={rows} />);
    expect(view).toContain(t("chatTask.preferences.title"));
    expect(view).toContain(t("chatTask.preferences.description"));
    expect(renderToStaticMarkup(<PreferenceRows rows={[]} />)).toContain(t("chatTask.preferences.empty"));
    for(const row of rows) expect(html).toContain(t(`chatTask.preferences.${row.task}`));
    expect(html).toContain(t("chatTask.feedback.work"));
    expect(html).toContain(t("chatTask.feedback.answer"));
    expect(html).toContain("small");
    expect(html).toContain("7");
    expect(html).toContain("2");
    expect(html+view).not.toContain("chatTask.");
    if(code!=="en") expect(t("chatTask.preferences.title")).not.toBe(tIn("en","chatTask.preferences.title"));
  } finally {setLocale(previous);}
});
