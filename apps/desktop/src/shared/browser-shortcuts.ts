export type BrowserShortcut = 'address' | 'new-tab' | 'close-tab' | 'restore-tab' | 'find' | 'zoom-in' | 'zoom-out' | 'zoom-reset';
export function browserShortcut(input: {key:string;meta?:boolean;control?:boolean;alt?:boolean;shift?:boolean}, platform:string):BrowserShortcut|null {
  if (input.alt || !(platform === 'darwin' ? input.meta : input.control)) return null;
  const key = input.key.toLowerCase();
  if (key === 't') return input.shift ? 'restore-tab' : 'new-tab';
  if (input.shift && key !== '+' && key !== '=') return null;
  return ({l:'address',w:'close-tab',f:'find','+':'zoom-in','=':'zoom-in','-':'zoom-out','0':'zoom-reset'} as const)[key as 'l'] ?? null;
}
