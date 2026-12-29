/** One explicit directory and one metadata-only question. No context lookup. */
export interface FolderQuery {
  kind: "count" | "list" | "newest";
  extension?: string;
  locale: string;
}

// Path placeholder is substituted after parsing. Limit extensions to literal
// file types so adjectives ("paid", "large", "hidden") never become filters.
const patterns: [string,RegExp,RegExp,RegExp][] = [
  ["tr", /^@ klasöründe kaç (?:([a-z0-9]+) )?dosya(?:sı)? var$/u,
    /^@ klasöründeki (?:([a-z0-9]+) )?dosyaları(?:nı)?(?: alfabetik (?:olarak|sırayla))? listele$/u,
    /^@ klasöründeki en son değiştirilen dosyanın adı nedir$/u],
  ["en", /^how many (?:([a-z0-9]+) )?files are (?:there )?in @$/u,
    /^list (?:the )?(?:([a-z0-9]+) )?files in @(?: in alphabetical order)?$/u,
    /^(?:what is the name of the most recently modified file|which file was modified last) in @$/u],
  ["de", /^wie viele dateien sind in @$/u,/^liste die dateien in @ auf$/u,/^welche datei in @ wurde zuletzt geändert$/u],
  ["fr", /^combien de fichiers y a-t-il dans @$/u,/^liste les fichiers dans @$/u,/^quel est le dernier fichier modifié dans @$/u],
  ["es", /^¿?cuántos archivos hay en @$/u,/^lista los archivos en @$/u,/^¿?cuál es el último archivo modificado en @$/u],
  ["it", /^quanti file ci sono in @$/u,/^elenca i file in @$/u,/^qual è l'ultimo file modificato in @$/u],
  ["pt", /^quantos arquivos há em @$/u,/^liste os arquivos em @$/u,/^qual é o último arquivo modificado em @$/u],
  ["ru", /^сколько файлов в @$/u,/^покажи список файлов в @$/u,/^какой файл в @ был изменён последним$/u],
  ["zh", /^@ 中有多少个文件$/u,/^列出@中的文件$/u,/^@中最后修改的文件是什么$/u],
  ["ja", /^@にファイルは何個ありますか$/u,/^@のファイルを一覧表示して$/u,/^@で最後に変更されたファイルは何ですか$/u],
  ["ko", /^@에 파일이 몇 개 있나요$/u,/^@의 파일 목록을 보여줘$/u,/^@에서 마지막으로 수정된 파일은 무엇인가요$/u],
];
const types=new Set("csv txt md json log pdf doc docx xls xlsx ppt pptx png jpg jpeg heic zip xml tsv".split(" "));
export function folderQuestion(goal:string): {path:string; query:FolderQuery}|undefined {
  if(goal.length>1200 || /[\x00-\x1f\x7f]/u.test(goal))return;
  if (!/^(?:[^"“”]*"[^"“”]+"[^"“”]*|[^"“”]*“[^"“”]+”[^"“”]*)$/u.test(goal))return;
  const parts=/^([^"“”]*)["“]([^"“”]+)["”]([^"“”]*)$/u.exec(goal);
  if(!parts || !/^(?:~?\/|[a-z]:[\\/])/iu.test(parts[2]!))return;
  const phrase=(parts[1]+"@"+parts[3]).normalize("NFC").trim().replace(/\s+/gu," ")
    .replace(/[.?!。？！]$/u,"").trimEnd().replace(/İ/gu,"i").toLowerCase();
  for(const [locale,count,list,newest] of patterns){
    for(const [kind,re] of [["count",count],["list",list],["newest",newest]] as const){
      const m=re.exec(phrase);
      if(!m)continue;
      if(m[1]&&!types.has(m[1]))return;
      return {path:parts[2]!,query:{kind,locale,extension:m[1]}};
    }
  }
}

// Only prefetch explicitly named, same-directory text. Keep interpretation in the model loop.
export function mixedFolderQuestion(goal:string){
  if(goal.length>1200 || /[\x00-\x1f\x7f]/u.test(goal))return;
  const en=/^count the ([a-z0-9]+) files in "([^"]+)" and read "([^"/\\]+\.txt)" there to (?:explain|summarize) [^"]+$/iu.exec(goal);
  const tr=/^"([^"]+)" klasöründeki ([a-z0-9]+) dosyalarını say ve aynı klasördeki "([^"/\\]+\.txt)" dosyasını okuyup [^"]+(?:açıkla|özetle)[.!]?$/iu.exec(goal);
  const path=en?.[2]??tr?.[1],ext=en?.[1]??tr?.[2],name=en?.[3]??tr?.[3];
  if(!path || !ext || !name || name.startsWith(".") || path!==path.trim())return;
  const request=folderQuestion('How many '+ext+' files are in "'+path+'"?');
  if(request)return {...request,document:path.replace(/\/$/,"")+"/"+name};
}
