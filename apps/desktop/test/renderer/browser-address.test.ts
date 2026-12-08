import { expect, it } from 'vitest';
import { resolveBrowserAddress, addressSuggestions, addressKey, browserOrigin, boundedZoom, enhancementLayoutKey } from '../../src/renderer/src/lib/browser-address.js';
it('navigates domains and searches ordinary words', () => {
 expect(resolveBrowserAddress('example.com/docs')).toBe('https://example.com/docs');
 expect(resolveBrowserAddress('https://example.com/a?q=b')).toBe('https://example.com/a?q=b');
 expect(resolveBrowserAddress('weather tomorrow')).toBe('https://duckduckgo.com/?q=weather%20tomorrow');
 expect(resolveBrowserAddress('localhost:3000')).toBe('https://localhost:3000/');
});
it('refuses dangerous schemes, credentials and controls', () => {
 for(const s of ['javascript:alert(1)','data:text/html,hi','file:///tmp/x','https://user:pass@example.com','user:pass@example.com','https://','https://exa mple.com','example.com\n.evil.com']) expect(resolveBrowserAddress(s)).toBeNull();
 expect(resolveBrowserAddress('  ')).toBeNull();
});
it('filters and deduplicates safe suggestions', () => {
 const v=(url:string,title='Example')=>({url,title,at:1});
 expect(addressSuggestions('exam',{bookmarks:[v('https://example.com'),v('javascript:exam')],history:[v('https://example.com'),v('https://example.org')]}).map(x=>x.url)).toEqual(['https://example.com/','https://example.org/']);
});
it('handles keys without stealing composition or modified shortcuts', () => {
 expect(addressKey('ArrowDown',-1,3)).toEqual({kind:'select',index:0});
 expect(addressKey('ArrowUp',0,3)).toEqual({kind:'select',index:2});
 expect(addressKey('Enter',1,3)).toEqual({kind:'submit',index:1});
 expect(addressKey('Escape',1,3)).toEqual({kind:'dismiss'});
 expect(addressKey('Enter',1,3,true)).toEqual({kind:'none'});
 expect(addressKey('ArrowDown',1,3,false,true)).toEqual({kind:'none'});
});
it('bounds origins/zoom and fences only visibility', () => {
 expect(browserOrigin('https://example.com:8443/path')).toBe('https://example.com:8443');
 expect(browserOrigin('https://u:p@example.com')).toBeNull();expect(browserOrigin('about:blank')).toBeNull();
 expect(boundedZoom(10)).toBe(2);expect(boundedZoom(.1)).toBe(.5);expect(boundedZoom(NaN)).toBe(1);
 expect(enhancementLayoutKey('history',false)).toBe(enhancementLayoutKey('site',false));
 expect(enhancementLayoutKey(null,false)).not.toBe(enhancementLayoutKey('history',false));
 expect(enhancementLayoutKey(null,true)).not.toBe(enhancementLayoutKey(null,false));
});
