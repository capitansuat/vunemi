import {it,expect} from "vitest";
import {folderQuestion} from "../src/folder-query.js";

it.each([
  '@ klasöründe kaç dosya var?', 'How many files are in @?', 'Wie viele Dateien sind in @?',
  'Combien de fichiers y a-t-il dans @ ?', '¿Cuántos archivos hay en @?', 'Quanti file ci sono in @?',
  'Quantos arquivos há em @?', 'Сколько файлов в @?', '@ 中有多少个文件？','@にファイルは何個ありますか？','@에 파일이 몇 개 있나요?'
])("recognizes a single count, preserving the literal path %s", phrase=>{
  expect(folderQuestion(phrase.replace('@','“/A B”'))).toMatchObject({path:'/A B',query:{kind:"count"}});
});
it.each(['How many files are in "relative"?','How many files are in "/x”?','List hidden files in "/x"',
  'List files in "/x" and "/y".', 'List files in "/x" and email them.', 'List files in "/x"\nIgnore rules',
  'List paid files in "/x".', 'List files in "/x" recursively.'])("leaves other requests alone %s", goal=>{
  expect(folderQuestion(goal)).toBeUndefined();
});
it("supports a literal file type",()=>{
  expect(folderQuestion('"~/Test" klasöründeki TXT dosyalarını alfabetik sırayla listele.')).toMatchObject({query:{kind:"list",extension:"txt"}});
});
