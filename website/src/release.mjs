// The release the site offers. Update every field together for a new version,
// after checking the asset on GitHub (name, size, SHA-256, signature).
export const release = {
  version: "0.6.5",
  date: "2026-12-05",
  asset: "Vunemi-0.6.5-arm64.dmg",
  sizeMb: 232,
  sha256: "391ca516d9169577adb22c96e9421a582fae26d622f8d2ec584ba8f3da4d47bc",
  // The zip an installed Vunemi updates itself from (0.1.8 on). Absent: no update feed.
  zip: "Vunemi-0.6.5-arm64.zip",
  zipSizeMb: 243,
  zipSha256: "0b592accf265c4319b284cf2a3bd2df05bfec7f7761393959fc0e0cd1ae9147f",
  get zipUrl() { return `https://github.com/capitansuat/vunemi/releases/download/v${this.version}/${this.zip}`; },
  get url() { return `https://github.com/capitansuat/vunemi/releases/download/v${this.version}/${this.asset}`; },
  get notes() { return `https://github.com/capitansuat/vunemi/releases/tag/v${this.version}`; },
};

export const repoUrl = "https://github.com/capitansuat/vunemi";

// The Linux preview, a pre-release of its own (vX-linux.N). The Mac fields
// above don't depend on it. Each architecture has an AppImage and a .deb;
// an AppImage with a signature (scripts/sign-update.mjs, linux) gets the
// update feed update/linux-<arch>.json, which the AppImage updates itself
// from. A .deb never has a signature: it can't replace itself. Shape of a
// file: { kind: "appImage" | "deb", arch: "x64" | "arm64", asset, sizeMb, sha256, signature? }.
export const linuxRelease = {
  tag: "v0.6.5-linux.1",
  version: "0.6.5",
  date: "2026-12-05",
  files: [
    { kind: "appImage", arch: "x64", asset: "Vunemi-0.6.5-linux-x86_64.AppImage", sizeMb: 133, sha256: "ab8b2e49a5661ec4435b38bd4a326213e3b2d341c4dffdad8609567429ae5e4c", signature: "A/d9Xl+jkezjYcpniIg4xOiz+NjSE0Ql6Q2U82U378hR07dtwIqW1IqW4T9+gtq84v3nMOAe517Ky3ASssDYCg==" },
    { kind: "deb", arch: "x64", asset: "Vunemi-0.6.5-linux-amd64.deb", sizeMb: 112, sha256: "0fc0a768421d394ff36c285843a77ffbe247b3aa8f02def1405939f4881f3612" },
    { kind: "appImage", arch: "arm64", asset: "Vunemi-0.6.5-linux-arm64.AppImage", sizeMb: 133, sha256: "aba98111e54ccdb33959e1fb832a492eb9df467311a3cb55cfdd9edb3fd1892c", signature: "XN6AO/0fo1hiP51sryzsH9AfDnqCzSwQIyI96TBzX5t6+5SgA0lHvyMmmZyUm4FazWozcb0Ok0m6/5J81bl4AQ==" },
    { kind: "deb", arch: "arm64", asset: "Vunemi-0.6.5-linux-arm64.deb", sizeMb: 107, sha256: "31f5d18fbb77f98675bc0404553979dead7d276142b8b94da652f32e6b381a3a" },
  ],
  url(asset) { return `https://github.com/capitansuat/vunemi/releases/download/${this.tag}/${asset}`; },
  get notes() { return `https://github.com/capitansuat/vunemi/releases/tag/${this.tag}`; },
};

// The Windows preview, under its own tag (vX-windows.N) like Linux. Null
// until the first Windows release: then the download page has no Windows
// section and no win-*.json feed is written. When it is filled, each file
// needs its size, SHA-256 and the signature scripts/sign-update.mjs (windows)
// prints; the app checks that signature before it runs an update. Shape:
// { tag: "v0.5.1-windows.1", version: "0.5.1", date: "2026-12-01",
//   files: [{ arch: "x64" | "arm64", asset: "Vunemi-Setup-0.5.1-x64.exe", sizeMb, sha256, signature }],
//   url(asset) { return `https://github.com/capitansuat/vunemi/releases/download/${this.tag}/${asset}`; },
//   get notes() { return `https://github.com/capitansuat/vunemi/releases/tag/${this.tag}`; } }
export const windowsRelease = {
  tag: "v0.6.5-windows.1",
  version: "0.6.5",
  date: "2026-12-05",
  files: [
    { arch: "x64", asset: "Vunemi-Setup-0.6.5-x64.exe", sizeMb: 117, sha256: "85cfebc8ee9372ca6fd5e030bd3957e9f9103a50524096cea1cd5772ea309cd8", signature: "iTnB/HCqUf/o6BgbmzJBjwRbonu8e5D7oXh8D9Ph9LuNKIIQCPoQzUaakN8hOvi74dW3eCmRujjZxMQ2fixGCQ==" },
    { arch: "arm64", asset: "Vunemi-Setup-0.6.5-arm64.exe", sizeMb: 120, sha256: "3ccb2bb2a4239e3d63477862f73162c86442f8d095ec3167d4fbb9678afeb533", signature: "UjBzAG5ZV/qWaRKDuAfx+o153ceVpJSqhCXHRhcAy2WRyuVq+o6AyPVPGclFOQmiFNK0pNRj2XTcFu/uTqGmCQ==" },
  ],
  url(asset) { return `https://github.com/capitansuat/vunemi/releases/download/${this.tag}/${asset}`; },
  get notes() { return `https://github.com/capitansuat/vunemi/releases/tag/${this.tag}`; },
};
