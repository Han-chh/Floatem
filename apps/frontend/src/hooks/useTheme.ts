import { useLayoutEffect } from "react";
import { useSettingsStore } from "../store/settingsStore";
import { getFloatemBridge } from "../lib/nativeBridge";
import type { ThemeId } from "../lib/models";

export function useTheme({ override, syncWithHost = true }: { override?: ThemeId; syncWithHost?: boolean } = {}) {
  const savedTheme = useSettingsStore((state) => state.theme);
  const theme = override ?? savedTheme;
  const settingsLoaded = useSettingsStore((state) => state.isLoaded);

  useLayoutEffect(() => {
    if (typeof document === "undefined") {
      return;
    }

    const root = document.documentElement;
    const syncVisibility = () => {
      root.dataset.floatemWindowVisible = String(document.visibilityState !== "hidden");
    };

    root.dataset.floatemTheme = theme;
    delete root.dataset.floatemAfterglowAppearance;
    root.style.colorScheme = "light";
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    if (syncWithHost && settingsLoaded) {
      void getFloatemBridge().setWindowTheme?.(theme);
    }

    return () => document.removeEventListener("visibilitychange", syncVisibility);
  }, [theme, settingsLoaded, syncWithHost]);

  return { resolvedTheme: theme };
}
