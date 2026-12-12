import { useEffect, useState } from "react";
import {
  subscribeToFloatingDockZoneEnter,
  subscribeToFloatingDockZoneLeave,
} from "../lib/nativeBridge";

// AppKit keeps tracking the pointer outside WKWebView. Use its boundary events
// to hand off the preview even when the DOM pointer coordinates stop updating.
export function useLocalDragPreviewVisibility(kind: "note" | "todo", activeId: string | null) {
  const [outsideId, setOutsideId] = useState<string | null>(null);

  useEffect(() => {
    setOutsideId(null);
    if (!activeId) {
      return;
    }

    const unsubscribeEnter = subscribeToFloatingDockZoneEnter((detail) => {
      if (detail.kind === kind && detail.id === activeId && detail.source === "preview") {
        setOutsideId(null);
      }
    });
    const unsubscribeLeave = subscribeToFloatingDockZoneLeave((detail) => {
      if (detail.kind === kind && detail.id === activeId) {
        setOutsideId(activeId);
      }
    });

    return () => {
      unsubscribeEnter();
      unsubscribeLeave();
    };
  }, [activeId, kind]);

  return !activeId || outsideId !== activeId;
}
