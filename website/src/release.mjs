// The release the site offers. Update every field together for a new version,
// after checking the asset on GitHub (name, size, SHA-256, signature).
export const release = {
  version: "0.6.2",
  date: "2026-12-05",
  asset: "Vunemi-0.6.2-arm64.dmg",
  sizeMb: 233,
  sha256: "8a108b77f96fa797c931a9c1cdd66eccb009d8cca846cadae58287423aa5214b",
  // The zip an installed Vunemi updates itself from (0.1.8 on). Absent: no update feed.
  zip: "Vunemi-0.6.2-arm64.zip",
  zipSizeMb: 243,
  zipSha256: "47888a8c077832e3264426520cb9b374c061f0a8cf7473555d41be688f36f82e",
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
  tag: "v0.6.2-linux.1",
  version: "0.6.2",
  date: "2026-12-05",
  files: [
    { kind: "appImage", arch: "x64", asset: "Vunemi-0.6.2-linux-x86_64.AppImage", sizeMb: 133, sha256: "949b38262f2a1f5d885e9ab0c68324fe4aee2febb98b8bafbc05a88f11ed6499", signature: "3FcgOG3kXn0rYOyQJdmlLSeJ1Xq1EMq9NwoPqqqo7fqzFu9kfm8WjlLyfjUCFZnjE+UuvZeWa8zk9kuYYdkfCQ==" },
    { kind: "deb", arch: "x64", asset: "Vunemi-0.6.2-linux-amd64.deb", sizeMb: 112, sha256: "b6ff507325cfd68de993a2c8a294b413a05a959e5d64c3d7ca1250674ee87894" },
    { kind: "appImage", arch: "arm64", asset: "Vunemi-0.6.2-linux-arm64.AppImage", sizeMb: 133, sha256: "e152f2141062cd230c835456729b6284b7c3e6ae2b2a89bd6f85ba41277d2433", signature: "MZohf9p6X0PHK9Qx+9q6QBUbvb1kdtCNCMLnVVLywuD9VWU3v41qRp5r9bkNNqqnitkaaHvqFyUCEgKQ5yqDAw==" },
    { kind: "deb", arch: "arm64", asset: "Vunemi-0.6.2-linux-arm64.deb", sizeMb: 107, sha256: "b24248cae17911d648f69c2829e7b8d828b24a7563571e41eff1d8a01b885c87" },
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
  tag: "v0.6.2-windows.1",
  version: "0.6.2",
  date: "2026-12-05",
  files: [
    { arch: "x64", asset: "Vunemi-Setup-0.6.2-x64.exe", sizeMb: 117, sha256: "cd2e67a8e6b7487cbc6fb908d5af3fe9decb5cc1742360bcaee993e57236b62e", signature: "6Xyu4/D9G1CEqimMQCRil5Qdk/fegckg803NN0ORUF9iuqzSRhZ2aJ3hfqkgj01u3z6X2Xz5Ut0XDmS+LC2CBw==" },
    { arch: "arm64", asset: "Vunemi-Setup-0.6.2-arm64.exe", sizeMb: 120, sha256: "4b3824dfbdc8e29d6279f5fd4dbd65ef44951ccfd81151a011bad30ae33d4ed8", signature: "qDBw1+FlA3ciLCqwUUUt3uRtw1zY5Xp59yvCL0rzn/ovL9g+zzS2EmAGt5SgFYy+5sr1+ii1NATEhwaXNFdXCw==" },
  ],
  url(asset) { return `https://github.com/capitansuat/vunemi/releases/download/${this.tag}/${asset}`; },
  get notes() { return `https://github.com/capitansuat/vunemi/releases/tag/${this.tag}`; },
};
