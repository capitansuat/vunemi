// The release the site offers. Update every field together for a new version,
// after checking the asset on GitHub (name, size, SHA-256, signature).
export const release = {
  version: "0.6.0",
  date: "2026-12-04",
  asset: "Vunemi-0.6.0-arm64.dmg",
  sizeMb: 232,
  sha256: "41bff4c4188fa2d7991578d05de0e5d1f721a898736c159e0a779cb0d5de035a",
  // The zip an installed Vunemi updates itself from (0.1.8 on). Absent: no update feed.
  zip: "Vunemi-0.6.0-arm64.zip",
  zipSizeMb: 243,
  zipSha256: "5eb4ae544f735a3a9852b996c2a5c6dc0740261cc7ec23a0bbdd3843a2e2d894",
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
  tag: "v0.6.0-linux.1",
  version: "0.6.0",
  date: "2026-12-04",
  files: [
    { kind: "appImage", arch: "x64", asset: "Vunemi-0.6.0-linux-x86_64.AppImage", sizeMb: 133, sha256: "0aa2c469f0c9341b90a0bb069cae4a92687dab9780348b2ba36a5272bb202682", signature: "BpUhvmKb1kvBSS4EfHk6G6nnjyQJW6eZ1vocZB4quWIGFWtESVlhjHFudX/4IQ/y4mygyjP2H8FQbA3i4WntBg==" },
    { kind: "deb", arch: "x64", asset: "Vunemi-0.6.0-linux-amd64.deb", sizeMb: 112, sha256: "40aa4e601bc8464427d42a470d008e7259e4d4e31aaccc872162cc1fa6e9eada" },
    { kind: "appImage", arch: "arm64", asset: "Vunemi-0.6.0-linux-arm64.AppImage", sizeMb: 133, sha256: "138e758b2d756ea9190a309e1b0b71c28199ab27925395bdb4672ffe51cedc82", signature: "xGEKWQX0nNI53mLoM3KiIo5k2E6Yc4/rT5QWSNBpirsUWznglhWP34fSt5rabrbn4qLkVyctB10MNOdB9eMTAw==" },
    { kind: "deb", arch: "arm64", asset: "Vunemi-0.6.0-linux-arm64.deb", sizeMb: 106, sha256: "04ae90f5b8e5664f3b96e12f0531e8cba7d1f509facda5a19b4504ca01d9638f" },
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
  tag: "v0.6.0-windows.1",
  version: "0.6.0",
  date: "2026-12-04",
  files: [
    { arch: "x64", asset: "Vunemi-Setup-0.6.0-x64.exe", sizeMb: 117, sha256: "6823e20a444683e25e7616b0316dfabfb03fc80b0581719f84e8852fb4f13256", signature: "JojTrI+qeBphVaeSVAxTcp6kpl6mB8oxBTH7zG8KZdMgHY+/NwbiMR/kNtjeEJQI/E62t+8kbbIwL33TKFctBg==" },
    { arch: "arm64", asset: "Vunemi-Setup-0.6.0-arm64.exe", sizeMb: 120, sha256: "827df8e537d5a8805cdfe5865cfac0e8c6cf05f39683254f8aa3eaee11a97f4f", signature: "rgcQl7+x6aQ/edeycQyy16MAxBEuxp4HXMbMJxh3gLUMAc605xHTtw9DEEZUXthhvYSzyq/MbNm2Nyo6pjLsDQ==" },
  ],
  url(asset) { return `https://github.com/capitansuat/vunemi/releases/download/${this.tag}/${asset}`; },
  get notes() { return `https://github.com/capitansuat/vunemi/releases/tag/${this.tag}`; },
};
