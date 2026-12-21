import type { OmuxSettings } from "../types";
import {
  applySidebarCapturePolicy,
  blankSidebarPreset,
  sidebarComparePolicy,
  SIDEBAR_COMPARE_FULL,
  type SidebarCapturePolicy,
  type SidebarComparePolicy,
  type SidebarPreset,
} from "../core/sidebars";

export function sidebarCapturePolicyFor(
  settings: OmuxSettings | undefined,
  isMobile: boolean,
): SidebarCapturePolicy {
  return {
    dimensions: settings?.saveSidebarDimensions === true,
    openState: !isMobile && settings?.captureSidebarOpenState !== false,
  };
}

export function sidebarComparePolicyFor(
  settings: OmuxSettings | undefined,
  isMobile: boolean,
  mode: "apply" | "capture" | "full",
): SidebarComparePolicy {
  if (mode === "full") return SIDEBAR_COMPARE_FULL;
  const capturePolicy = sidebarCapturePolicyFor(settings, isMobile);
  return sidebarComparePolicy({
    saveSidebarDimensions: capturePolicy.dimensions,
    captureSidebarOpenState: capturePolicy.openState,
    allowMissingFields: mode === "apply",
  });
}

export function applySidebarSettingsPolicy(
  preset: SidebarPreset,
  settings: OmuxSettings | undefined,
  isMobile: boolean,
): SidebarPreset {
  return applySidebarCapturePolicy(preset, sidebarCapturePolicyFor(settings, isMobile));
}

export function emptySidebarPreset(): SidebarPreset {
  return blankSidebarPreset();
}
