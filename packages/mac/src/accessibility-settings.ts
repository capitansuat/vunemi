import {release} from "node:os";

// The historic Privacy_Accessibility deep link now points to the control
// override panel. Privacy_AccessibilityApps is for designated assistive apps.
export function usesControlOverride(platform: string = process.platform, kernel = release()) {
  return platform === "darwin" && Number.parseInt(kernel, 10) >= 26;
}
