import { expect, it } from 'vitest';
import { parseBrowserAction, browserLibraryQuery } from '../../src/main/browser-experience-input.js';
it.each([null, [], 'open', {}, {kind:'unknown'}, {kind:'retry',tabId:'1',extra:true}, {kind:'retry',tabId:''}, {kind:'find',tabId:'1',text:'x'.repeat(201)}, {kind:'zoom',tabId:'1',factor:NaN}, {kind:'zoom',tabId:'1',factor:3}, {kind:'site',origin:'https://example.com/path',agent:'allow',downloads:'ask'}, {kind:'site',origin:'file:///',agent:'allow',downloads:'allow'}, {kind:'site',origin:'https://example.com',agent:'allow',downloads:'unknown'}, {kind:'save-workspace',name:'x'.repeat(61)}, {kind:'open',url:'javascript:alert(1)'}, {kind:'open',url:'https://user:password@example.com/'}])('refuses malformed or overbroad action %#', input => { expect(()=>parseBrowserAction(input)).toThrow(); });
it('refuses getters without evaluating them',()=>{let read=false;const input={get kind(){read=true;return 'clear-history'}};expect(()=>parseBrowserAction(input)).toThrow();expect(read).toBe(false);});
it('accepts exact actions without keeping caller objects',()=>{const input={kind:'site',origin:'https://example.com',agent:'block',downloads:'ask'} as const;expect(parseBrowserAction(input)).toEqual(input);expect(parseBrowserAction(input)).not.toBe(input);expect(parseBrowserAction({kind:'find',tabId:'2',text:'hello',forward:false})).toEqual({kind:'find',tabId:'2',text:'hello',forward:false});expect(parseBrowserAction({kind:'restore'})).toEqual({kind:'restore'});});
it('bounds renderer history queries and rejects nontext',()=>{expect(browserLibraryQuery(undefined)).toBe('');expect(browserLibraryQuery('  example  ')).toBe('example');expect(()=>browserLibraryQuery({})).toThrow();expect(()=>browserLibraryQuery('x'.repeat(201))).toThrow();});

it.each([
 {agent:['allow'],downloads:'ask'}, {agent:'allow',downloads:['ask']},
 {agent:new String('allow'),downloads:'block'}, {agent:'block',downloads:new String('allow')},
 {agent:{toString:():string=> 'allow'},downloads:'ask'}, {agent:'block',downloads:{toString:():string=> 'block'}},
])('rejects nonliteral site enums rather than coercing them: %j', enums=>{
 expect(()=>parseBrowserAction({kind:'site',origin:'https://example.com',...enums})).toThrow('Invalid browser action.');
});
it('does not execute caller-controlled enum coercion',()=>{
 let coerced=false;
 const agent={toString():string{coerced=true;return 'allow';}};
 expect(()=>parseBrowserAction({kind:'site',origin:'https://example.com',agent,downloads:'ask'})).toThrow();
 expect(coerced).toBe(false);
});
it.each(['allow','block'] as const)('accepts all literal site download policies for agent=%s',agent=>{
 for(const downloads of ['allow','ask','block'] as const){
  const value={kind:'site' as const,origin:'https://example.com',agent,downloads};
  expect(parseBrowserAction(value)).toEqual(value);
 }
});
it.each(['😀'.repeat(60),'😀'.repeat(40)+'a'.repeat(20),'  '+'a'.repeat(60)+'  '])('accepts a trimmed workspace name of 60 Unicode code points: %#',name=>{
 expect(parseBrowserAction({kind:'save-workspace',name})).toEqual({kind:'save-workspace',name:name.trim()});
});
it.each(['😀'.repeat(59)+'aa','😀'.repeat(40)+'a'.repeat(21),'😀'.repeat(61),'a'.repeat(121)])('rejects workspace names exceeding either code-point or UTF-16 bound: %#',name=>{
 expect(()=>parseBrowserAction({kind:'save-workspace',name})).toThrow('Invalid browser action.');
});
