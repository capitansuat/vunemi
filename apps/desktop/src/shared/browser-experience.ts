import type { QuotedSource } from "@vunemi/agent-core";
/** Browser UI contracts. History is local user data, never automatic model context. */
export interface BrowserVisit { url: string; title: string; at: number }
export interface BrowserSiteRule { origin: string; agent: "allow" | "block"; downloads: "allow" | "ask" | "block" }
export interface BrowserSession { tabs: BrowserVisit[]; activeUrl: string | null }
export interface BrowserWorkspace { id: string; name: string; tabs: BrowserVisit[]; activeUrl: string | null; at: number }
export interface BrowserLibraryView { history: BrowserVisit[]; bookmarks: BrowserVisit[]; closedTabs: BrowserVisit[]; session: BrowserSession; siteRules: BrowserSiteRule[]; workspaces: BrowserWorkspace[] }
export interface BrowserDownload { id: string; name: string; received: number; total: number; state: "progressing" | "completed" | "cancelled" | "interrupted" }
export interface BrowserFindResult { matches: number; activeMatchOrdinal: number; finalUpdate: boolean }
export type BrowserSelectionAction = "explain" | "translate" | "note" | "watch";
export interface BrowserSelection { tabId: string; url: string; title: string; text: string; action: BrowserSelectionAction }
export type BrowserAction =
  | { kind: "bookmark"; tabId: string }
  | { kind: "open"; url: string }
  | { kind: "restore"; url?: string }
  | { kind: "clear-history" }
  | { kind: "site"; origin: string; agent: "allow" | "block"; downloads: "allow" | "ask" | "block" }
  | { kind: "find"; tabId: string; text: string; forward?: boolean }
  | { kind: "stop-find"; tabId: string }
  | { kind: "zoom"; tabId: string; factor: number }
  | { kind: "cancel-download"; id: string }
  | { kind: "retry"; tabId: string }
  | { kind: "save-workspace"; name: string }
  | { kind: "restore-workspace"; id: string }
  | { kind: "delete-workspace"; id: string };

export type BrowserSelectionDraft = BrowserSelection & { quote: QuotedSource };
