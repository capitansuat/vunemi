/**
 * The add-ons: programs Vunemi can use but does not carry. Each is one file,
 * pinned by size and SHA-256, and downloaded only when the user asks for it
 * in Settings.
 *
 * Releases normally come from Vunemi's byte-identical mirror. An explicitly
 * verified pin can opt into its official publisher's exact release until a
 * new mirror is published. Both routes require the same size, SHA-256 and
 * publisher signature; no latest-version or arbitrary download URL is used.
 *
 * The first ones are the ArtCraft team's Craft apps (MIT or Apache-2.0), in
 * their headless command-line form.
 */

import type { AddonCategory, AddonId } from "../../shared/ipc.js";

export type { AddonId };

/**
 * One row of the catalogue. The list is meant to grow: a new add-on is a row
 * here, its texts in the language catalogs, and its tools (see tools.ts).
 */
export interface AddonSource {
  id: AddonId;
  category: AddonCategory;
  /** The program's own name, shown beside what it is for. */
  engine: string;
  publisher: string;
  /** SPDX expression, as the project states it. */
  licence: string;
  /** The project itself, owner/name on GitHub: where the user can read about it. */
  repo: string;
  /** The project's own version tag; also the name of the folder it is installed in. */
  tag: string;
  /** Mirror release used when upstream is absent (see ADDON_SHELF). */
  shelf: string;
  /** Use the exact official repo/tag/file until its verified mirror is published. */
  upstream?: true;
  file: string;
  /** The folder the zip unpacks to. */
  folder: string;
  binary: string;
  size: number;
  sha256: string;
}

/** Where the copies are kept: releases of Vunemi's own repository, apart from the app's versions. */
export const ADDON_SHELF = "capitansuat/vunemi";

/** Learning Machines LLC, who sign every Craft release. */
export const ADDON_TEAM = "DJ6XS33FX8";

const craft = (id: AddonId, category: AddonCategory, engine: string, version: string, size: number, sha256: string, upstream?: true): AddonSource => {
  const name = engine.toLowerCase();
  const folder = `${name}-cli-${version}-macos-universal`;
  return { id, category, engine, publisher: "ArtCraft", licence: "MIT OR Apache-2.0", repo: `storytold/${name}`, tag: `v${version}`, shelf: "addons-4", file: `${folder}.zip`, folder, binary: `${name}-cli`, size, sha256, ...(upstream ? { upstream } : {}) };
};

export const ADDONS: readonly AddonSource[] = [
  craft("documents", "office", "WordCraft", "0.20.2", 119_264_190, "fe1eb0b997a12a5d21b9c5b1d8f67254ef26345026ca778d6f15b28279368977", true),
  craft("sheets", "office", "GridCraft", "0.20.0", 21_049_868, "bc35bdc767ee4e058688d4c96b70946163bfb2ed5aea009af6d9521d2b14f9cd", true),
  craft("slides", "office", "DeckCraft", "0.20.0", 96_301_900, "bf4bbf5e44cc6f764c6ef8b6c1aad1479e7ea10871177b0aee752aeeec567dc0", true),
  craft("pdf", "office", "PdfCraft", "0.23.2", 103_536_584, "f071830bfe1db6511787296131abba08a6ba450a1871da2c10fe7b6377141bf4", true),
  craft("drawing", "images", "VectorCraft", "0.25.3", 177_859_228, "b5ade5891b24b27aed8a4f854d8a06fe95c24c2031d334a6e579f82bd0fc3631", true),
  craft("photo", "images", "PhotoCraft", "0.24.3", 139_320_585, "f504bf72b91905864a91510532945f9e3dbd97754181db056e7dd2ed4e52ee15", true),
  craft("video", "video", "FilmCraft", "0.21.1", 103_238_382, "97580c16a9ec5f45ca2748fd5d59d689317f947a4776b17a7e236401db877b75", true),
];

export function addonUrl(a: AddonSource): string {
  if (a.upstream) {
    // Routing is a catalogue choice, never a caller-supplied URL or "latest".
    const name = /^storytold\/(wordcraft|gridcraft|deckcraft|pdfcraft|vectorcraft|photocraft|filmcraft)$/.exec(a.repo)?.[1];
    if (!name || !/^v\d+\.\d+\.\d+$/.test(a.tag)
      || a.file !== `${name}-cli-${a.tag.slice(1)}-macos-universal.zip`)
      throw new Error("Invalid official add-on release coordinates.");
    return `https://github.com/${a.repo}/releases/download/${a.tag}/${a.file}`;
  }
  return `https://github.com/${ADDON_SHELF}/releases/download/${a.shelf}/${a.file}`;
}

/** GitHub, and the hosts it sends a release download on to. */
export function allowedAddonUrl(url: URL): boolean {
  const host = url.hostname;
  return url.protocol === "https:" && (host === "github.com" || host.endsWith(".githubusercontent.com"));
}
