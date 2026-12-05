// The release the site offers. Update every field together for a new version,
// after checking the asset on GitHub (name, size, SHA-256, signature).
export const release = {
  version: "0.6.4",
  date: "2026-12-05",
  asset: "Vunemi-0.6.4-arm64.dmg",
  sizeMb: 232,
  sha256: "1d3a680a3a2e48e7db850ec5cae457d53a2eddea748d19e941188d71bda9dc66",
  // The zip an installed Vunemi updates itself from (0.1.8 on). Absent: no update feed.
  zip: "Vunemi-0.6.4-arm64.zip",
  zipSizeMb: 243,
  zipSha256: "ae0d1df43ec850d60c13a7bca70d64636e4e1b340755baa8a002cf8a957f26df",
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
  tag: "v0.6.4-linux.1",
  version: "0.6.4",
  date: "2026-12-05",
  files: [
    { kind: "appImage", arch: "x64", asset: "Vunemi-0.6.4-linux-x86_64.AppImage", sizeMb: 133, sha256: "1fef0d3b10930c4ca10c4e1b56c7fd177f88b8a978e545ef804e3922e1a81e11", signature: "6Ob0NTdh+KYY78ok18ba8UmQyIMHRV7u2PHkEaTpijlm4hCkRPj18a+AGjJPTFnzeZV9aDo8yE2LbLUoK202Dg==" },
    { kind: "deb", arch: "x64", asset: "Vunemi-0.6.4-linux-amd64.deb", sizeMb: 112, sha256: "ed1af13e57d3cdac37af84dd366c67b2146b9e3d871bb27c506d91b857a23dea" },
    { kind: "appImage", arch: "arm64", asset: "Vunemi-0.6.4-linux-arm64.AppImage", sizeMb: 133, sha256: "75eb21704a8cbe31aa3fcd29faca80a6a45171e8e5fe83f0d3e47d200d34d80e", signature: "zVRmO1oVh+v/fyQcphe+sPmnZ2DrUrQKWk6llfh67zenmmXYOeob86LZfM6GR4bINboxkmMIOVkuBaLFAdM6DA==" },
    { kind: "deb", arch: "arm64", asset: "Vunemi-0.6.4-linux-arm64.deb", sizeMb: 107, sha256: "cc8e9638fbcd2e2ace2d8576498bb594ce2fc889b5051c6bc046917b7775396d" },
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
  tag: "v0.6.4-windows.1",
  version: "0.6.4",
  date: "2026-12-05",
  files: [
    { arch: "x64", asset: "Vunemi-Setup-0.6.4-x64.exe", sizeMb: 117, sha256: "b7b32f7a211a7b5fdc9165ac0b26863de543c3f8a5b0a5a90e84ee0ae77eb25b", signature: "6kH0H+2520iXtCP1h9NJOL7pHuNsMh8jKdkUtjVK2OcEIjrYeE/Z7u9wKIB5TaVP7tV71e60wjq+15H9Dt2fDQ==" },
    { arch: "arm64", asset: "Vunemi-Setup-0.6.4-arm64.exe", sizeMb: 120, sha256: "e1d12512e829d7acd7af69d707ce26a564b8574ed61ca58d80224418652e2fa1", signature: "Dn4i7B9LenMGcHaC3jMW54PXuie+cPkkAnCy7Lf2hTshyePijp3M4AN0M3dj12gpBjTaVnDneUol9TIhL/F3Bw==" },
  ],
  url(asset) { return `https://github.com/capitansuat/vunemi/releases/download/${this.tag}/${asset}`; },
  get notes() { return `https://github.com/capitansuat/vunemi/releases/tag/${this.tag}`; },
};
