// The release the site offers. Update every field together for a new version,
// after checking the asset on GitHub (name, size, SHA-256, signature).
export const release = {
  version: "0.6.1",
  date: "2026-12-05",
  asset: "Vunemi-0.6.1-arm64.dmg",
  sizeMb: 232,
  sha256: "6e275017f1e0db8a293ddb7c54b9daf92c2a7ee957baeab8c96512e967ed4d9f",
  // The zip an installed Vunemi updates itself from (0.1.8 on). Absent: no update feed.
  zip: "Vunemi-0.6.1-arm64.zip",
  zipSizeMb: 243,
  zipSha256: "b750e80ba57637cb6e0faf511e150ff8b32409a1b8d2f0d94a632dbe2ede9ea9",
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
  tag: "v0.6.1-linux.1",
  version: "0.6.1",
  date: "2026-12-05",
  files: [
    { kind: "appImage", arch: "x64", asset: "Vunemi-0.6.1-linux-x86_64.AppImage", sizeMb: 133, sha256: "ec41e65da7e37b7cd42375e4b3cab481aab13e34b6f834dc3b8d37398c7e470a", signature: "0Yyj+lIzFiYzyqeF/b4bLCL9SKKBNeMl40SmO4y3AaAaAuyke6bytNoJHa6qyt8RU60zDBFAom/RQJojtcv4Ag==" },
    { kind: "deb", arch: "x64", asset: "Vunemi-0.6.1-linux-amd64.deb", sizeMb: 112, sha256: "34b706b4825c15abc677e92accc1e8319af2309f328568063cbff8a2c7139fee" },
    { kind: "appImage", arch: "arm64", asset: "Vunemi-0.6.1-linux-arm64.AppImage", sizeMb: 133, sha256: "a417b9b448bcc204c6d08f507d8d8d2c8c56effbca937c9fa7e27d9967bf28b7", signature: "3kkCh1UKvUkCUyHlaIuFjH2n0K47Ga7QpMMPPKk5ZN/bxTFZQHUDNzFEpL0Pmr5d9+QdnXuoyIY4RXy0YmfSCA==" },
    { kind: "deb", arch: "arm64", asset: "Vunemi-0.6.1-linux-arm64.deb", sizeMb: 106, sha256: "49b6a9d70b76fa133834aaed7ae314b5e2793a1eaeceecc653b76fead5e12c53" },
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
  tag: "v0.6.1-windows.1",
  version: "0.6.1",
  date: "2026-12-05",
  files: [
    { arch: "x64", asset: "Vunemi-Setup-0.6.1-x64.exe", sizeMb: 117, sha256: "bfb0edc23286da2c606ffbe0cd8755e7f29bcd7c555982106c4e8eb397485ee5", signature: "7JINfVfT48ZOM3PyCvPxSkKnN05zG6DWr9mmSt6rLPPl6gheUX7rn6NLDmtotABQzswFH5bQDd9Fbru39PAgDw==" },
    { arch: "arm64", asset: "Vunemi-Setup-0.6.1-arm64.exe", sizeMb: 120, sha256: "0a27fccc7f88848bc05235dc25ae9293ad017e6f7e7217e1882da3d145ebb39c", signature: "k6RAKLTiPBUssiKI5D6gCHlGipzwrk4uJxaZ7XeKKU15wLjC2gWRPqWMnYK9csbczN8EE3BuWKmD3dDd0lhsBA==" },
  ],
  url(asset) { return `https://github.com/capitansuat/vunemi/releases/download/${this.tag}/${asset}`; },
  get notes() { return `https://github.com/capitansuat/vunemi/releases/tag/${this.tag}`; },
};
