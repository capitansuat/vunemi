// The release the site offers. Update every field together for a new version,
// after checking the asset on GitHub (name, size, SHA-256, signature).
export const release = {
  version: "0.6.3",
  date: "2026-12-05",
  asset: "Vunemi-0.6.3-arm64.dmg",
  sizeMb: 232,
  sha256: "ddc14229237a8dde70547caba722e9ea3483ae7edcddcac9dba2e8639c6b4591",
  // The zip an installed Vunemi updates itself from (0.1.8 on). Absent: no update feed.
  zip: "Vunemi-0.6.3-arm64.zip",
  zipSizeMb: 243,
  zipSha256: "32381634fe6b3c31aec64797017f91ac1a4651f411a7de1c0e04789e3490855a",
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
  tag: "v0.6.3-linux.1",
  version: "0.6.3",
  date: "2026-12-05",
  files: [
    { kind: "appImage", arch: "x64", asset: "Vunemi-0.6.3-linux-x86_64.AppImage", sizeMb: 133, sha256: "318c68fee1e1e27c1188b0e775c7725bd6ae7a2d04c0f63a4f166610bfe1d529", signature: "PD5R8vtluuuL7DYRmF4ZkvsmfpWivf2Q9hSMdDMvSYWzp3OJUFolioo2ZomAX1BJq+llEE4PifpMPFINAgGVDA==" },
    { kind: "deb", arch: "x64", asset: "Vunemi-0.6.3-linux-amd64.deb", sizeMb: 112, sha256: "34e5e08a5afd3435f622d95a386f3127eccfada1d3142f26d64b8ce33ad99829" },
    { kind: "appImage", arch: "arm64", asset: "Vunemi-0.6.3-linux-arm64.AppImage", sizeMb: 133, sha256: "703dc39b423e4e4a0859e78e802005321b587510d9991506471421855f6099fb", signature: "lITlErIeSNKzZQD8aAHPxXPyLNy9CqoZ8ykO5o6fEBwmccGPfsQ3MkaeQHcXu5mjM134Dot2U8hb9KZgWL0yBQ==" },
    { kind: "deb", arch: "arm64", asset: "Vunemi-0.6.3-linux-arm64.deb", sizeMb: 107, sha256: "1d54e1b47abbfb289466b2981f7f61e635adc3e7b1a9489f1e51ecfe6a130be7" },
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
  tag: "v0.6.3-windows.1",
  version: "0.6.3",
  date: "2026-12-05",
  files: [
    { arch: "x64", asset: "Vunemi-Setup-0.6.3-x64.exe", sizeMb: 117, sha256: "aba61ad64bd74ace74f3544a8585737f7d40c9624e9dc10a629835fea351cbcd", signature: "0wPgEhoMXVpVru7PeqlYn7IjbLXtbJBvtt/c2ESgcIuJYrmik9tjuW+gvQUmkET/lu5J169nSlpb/0plUHxuAw==" },
    { arch: "arm64", asset: "Vunemi-Setup-0.6.3-arm64.exe", sizeMb: 120, sha256: "b64a0370ae4bb6d2d3607b091b177d1b4546a8a22e05691d31c6ba779a04ddad", signature: "pyh5mlw9OLB1gezeguMysH3PiIVhW9L+rJtJENMFajDf01DLsJuJt1ngrgc3XZ7SeuXW4H/072LzmL1yWulnCA==" },
  ],
  url(asset) { return `https://github.com/capitansuat/vunemi/releases/download/${this.tag}/${asset}`; },
  get notes() { return `https://github.com/capitansuat/vunemi/releases/tag/${this.tag}`; },
};
