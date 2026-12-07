// The release the site offers. Update every field together for a new version,
// after checking the asset on GitHub (name, size, SHA-256, signature).
export const release = {
  version: "0.6.10",
  date: "2026-12-07",
  asset: "Vunemi-0.6.10-arm64.dmg",
  sizeMb: 232,
  sha256: "773a045511ec0d46c9359881890d5d0a031941a19ccb0065326050560204340b",
  // The zip an installed Vunemi updates itself from (0.1.8 on). Absent: no update feed.
  zip: "Vunemi-0.6.10-arm64.zip",
  zipSizeMb: 243,
  zipSha256: "6bdd029e6d910e235ef58d2c25ad73123b9930188da1d4c76a371a2bf1bdac3d",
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
  tag: "v0.6.7-linux.1",
  version: "0.6.7",
  date: "2026-12-06",
  files: [
    { kind: "appImage", arch: "x64", asset: "Vunemi-0.6.7-linux-x86_64.AppImage", sizeMb: 133, sha256: "4f5e4454b1e85dd5c5822e1c50827aea4035973b76527e533ce1919cf611df76", signature: "lTMr7dgbGSsCvWoxIwvaCcWQcSdKRdPtwOtmoaNwce10cGp6jTb58iXSpqLSS2HhpPjzOzYO6dIwxMQf89pnCA==" },
    { kind: "deb", arch: "x64", asset: "Vunemi-0.6.7-linux-amd64.deb", sizeMb: 112, sha256: "0a73bb3b1a458200d6eb0babafdacb148c7aa2f4ed2b61916cf2da70787f8022" },
    { kind: "appImage", arch: "arm64", asset: "Vunemi-0.6.7-linux-arm64.AppImage", sizeMb: 133, sha256: "874ea58d9e88404353ec3c5a9c2e641a351da5119dcd974a79283bab9bb4abc9", signature: "lGPqRfnvLKViJGbtYb6PCpQlA6WkZ3VHXaKcOXAiG76c+YmnfZPs668M2tsabKaCJbuAdKWYDgKmKclP0pdsDg==" },
    { kind: "deb", arch: "arm64", asset: "Vunemi-0.6.7-linux-arm64.deb", sizeMb: 107, sha256: "521b57017f8865b3f88aecbee0cc43f811746c2f92b3f1a871b05c89e2f73026" },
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
  tag: "v0.6.7-windows.1",
  version: "0.6.7",
  date: "2026-12-06",
  files: [
    { arch: "x64", asset: "Vunemi-Setup-0.6.7-x64.exe", sizeMb: 117, sha256: "4c52786bb4a0270605ed273fb40635ad024502692f34e52f95f7c85afd587d7d", signature: "nl8fsOYUI3Pua5icT44nadQq0KAMEjgrPGL4l/3+ULBcMR2WUdtKTrXvYV8LObFDPmuLdxIVoBIXcVULoFQmBg==" },
    { arch: "arm64", asset: "Vunemi-Setup-0.6.7-arm64.exe", sizeMb: 120, sha256: "15fcf9674a48bc304e9317992f6c2ace4e9323f37285ead644aae1af8ca9fe88", signature: "iAeSDbqNn1Xx/NNd+t8wBVLQo3lMIfceHnDgkRa92YMctoLVY1eX01BuxV4jFH0yk59g2QTr6JEo0Zcf5MAUDQ==" },
  ],
  url(asset) { return `https://github.com/capitansuat/vunemi/releases/download/${this.tag}/${asset}`; },
  get notes() { return `https://github.com/capitansuat/vunemi/releases/tag/${this.tag}`; },
};
