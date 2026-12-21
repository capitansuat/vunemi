/** Only use after successful read-only work. Never authorize another action. */
export function answerIssue(goal:string, text:string):string | undefined {
  const answer=text.trim();
  if (!answer || /^(?:(?:sure|ok(?:ay)?|certainly)[,.! ]+)?(?:i(?:['’]ll| will| am going to) (?:complete|do|finish|prepare|perform|start|work on|handle|proceed with) (?:the |this |your )?(?:task|report|analysis|it|request|that|work)|(?:görevi|raporu|analizi|işlemi) (?:tamamlayacağım|hazırlayacağım|yapacağım))(?: now| shortly)?[.!… ]*$/iu.test(answer))
    return "The answer contains no result. Give the requested result from existing evidence.";
  if (/\breturn only (?:the )?(?:flags|codes|identifiers|ids)\b[^.!?\n]{0,80}\bseparated by spaces\b/iu.test(goal)
      && !/^[\p{L}\p{N}_.-]+(?: [\p{L}\p{N}_.-]+)*$/u.test(answer))
    return "Return only the requested identifiers in order, on one line separated by single spaces. Omit prose, bullets and markdown.";
  const lines=answer.split(/\r?\n/);
  const header=/\bCSV (?:report )?with (?:the )?header\s+[`"]?([\w-]+(?:,[\w-]+)+)/i.exec(goal)?.[1];
  if(header) {
    if(lines[0]!==header) return "Use the exact requested CSV header, without a preface or markdown.";
    const width=header.split(",").length;
    if(!answer.includes('"') && lines.some(line=>line.split(",").length!==width))
      return "Every row must match the requested CSV column count.";
  }
  const last=/\blast line:\s*([A-Z][A-Z_]{1,30})\s+then\b/i.exec(goal)?.[1];
  if(last && last===last.toUpperCase() && !lines.at(-1)?.startsWith(last+" "))
    return "The final line must start with the requested label followed by a space and the result.";
  return;
}
