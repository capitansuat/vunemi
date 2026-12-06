// The release the site offers. Update every field together for a new version,
// after checking the asset on GitHub (name, size, SHA-256, signature).
export const release = {
  version: "0.6.6",
  date: "2026-12-06",
  asset: "Vunemi-0.6.6-arm64.dmg",
  sizeMb: 232,
  sha256: "b40fd0ba3a52c546f041e7e3e13c8d60a629277c2b2d06ac9dd174f0976d5844",
  // The zip an installed Vunemi updates itself from (0.1.8 on). Absent: no update feed.
  zip: "Vunemi-0.6.6-arm64.zip",
  zipSizeMb: 243,
  zipSha256: "132973ef4ab8bd08e3a38bf784a3c4340e64ebcd2a910dca206432c0c1cb47b2",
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
  tag: "v0.6.6-linux.1",
  version: "0.6.6",
  date: "2026-12-06",
  files: [
    { kind: "appImage", arch: "x64", asset: "Vunemi-0.6.6-linux-x86_64.AppImage", sizeMb: 133, sha256: "f87b634e2c6a75b16150dd4672493a6b683f9f3a23c7f3f71f19fdc0f4e9a4a3", signature: "84iitIkpPllPsHEunELDo4Qs2JPEkThaT2yR6Pe0I4fbK0iATLj7IIpp2yUHeU1M6GQalPv8SbliUACelqpJDw==" },
    { kind: "deb", arch: "x64", asset: "Vunemi-0.6.6-linux-amd64.deb", sizeMb: 112, sha256: "e279ba1b2be354423978c901a69188e107a4908ffcacefcd7fbbc31767e749b4" },
    { kind: "appImage", arch: "arm64", asset: "Vunemi-0.6.6-linux-arm64.AppImage", sizeMb: 133, sha256: "59ab489e565e7bfd24a29f469f2f1bdcfb87a27b1e857f7f0357ee5317781c90", signature: "C05nXPMsfkweoOuEIejWZDCLXIIuP6vOcMyLG/JtOrB+P5TYfz4cl7f9r7mufzESbntfPmyd20IeYIQPYBT+Bg==" },
    { kind: "deb", arch: "arm64", asset: "Vunemi-0.6.6-linux-arm64.deb", sizeMb: 107, sha256: "939a763afc9bf78941d44f598739f63217d17aaee01a96bb724e40e1f55549c7" },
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
  tag: "v0.6.6-windows.1",
  version: "0.6.6",
  date: "2026-12-06",
  files: [
    { arch: "x64", asset: "Vunemi-Setup-0.6.6-x64.exe", sizeMb: 117, sha256: "c91b37eaf84e3d16accb97db29b0b9fe3407bcc61130570328ce6ff0b96c7b0e", signature: "P4E3vq20S7r+h4YV/ooqsDEnHVg4SR8HJ8cV3OI7VToewNbn3rJ+K+bZCRtoKIYwregcyO4tqziN547cX7N2DQ==" },
    { arch: "arm64", asset: "Vunemi-Setup-0.6.6-arm64.exe", sizeMb: 120, sha256: "e1aefc893e99fd1226f681174566ae7c19b8434b99ef8e5f91959e4581e6595e", signature: "89W9vh71+KElNUe7ItVuv5tNx2rf1dorFSqGro5ugems7oNnt30I//CaWNmFGpLevLYy/rKrS55aUX7OZWDVBA==" },
  ],
  url(asset) { return `https://github.com/capitansuat/vunemi/releases/download/${this.tag}/${asset}`; },
  get notes() { return `https://github.com/capitansuat/vunemi/releases/tag/${this.tag}`; },
};
