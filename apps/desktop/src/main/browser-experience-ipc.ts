import { CH } from '../shared/ipc.js';
import type { BrowserDownload } from '../shared/browser-experience.js';
import type { BrowserExperience } from './browser-experience.js';
import { parseBrowserAction } from './browser-experience-input.js';
interface Options {
  handle: (channel: string, listener: (event: unknown, ...args: any[]) => unknown) => void;
  isOwner: (event: unknown) => boolean;
  experience: Pick<BrowserExperience, 'query' | 'action'>;
  downloads: () => BrowserDownload[];
  activeOrigin: () => string | null;
  confirm: (kind: 'clear-history' | 'delete-workspace') => Promise<boolean>;
}
export function registerBrowserExperienceHandlers(opts: Options): void {
  const owner = (event: unknown) => { if (!opts.isOwner(event)) throw new Error('Browser controls require the application window.'); };
  opts.handle(CH.browserLibrary, (event, query) => { owner(event); return opts.experience.query(query); });
  opts.handle(CH.browserDownloads, event => { owner(event); return opts.downloads(); });
  opts.handle(CH.browserAction, (event, value) => {
    owner(event);
    const action = parseBrowserAction(value);
    if (action.kind === 'site' && opts.activeOrigin() !== action.origin) throw new Error('The displayed site changed.');
    if (action.kind === 'clear-history' || action.kind === 'delete-workspace') {
      return opts.confirm(action.kind).then(confirmed => confirmed ? opts.experience.action(action) : undefined);
    }
    return opts.experience.action(action);
  });
}
