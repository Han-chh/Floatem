import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useLocalDragPreviewVisibility } from "../../src/hooks/useLocalDragPreviewVisibility";
import {
  FLOATING_DOCK_ZONE_ENTER_EVENT,
  FLOATING_DOCK_ZONE_LEAVE_EVENT,
} from "../../src/lib/nativeBridge";

function boundaryEvent(event: string, kind: string, id: string, source = "preview") {
  act(() => {
    window.dispatchEvent(new CustomEvent(event, { detail: { kind, id, source } }));
  });
}

describe("useLocalDragPreviewVisibility", () => {
  it.each(["note", "todo"] as const)("hands off the %s preview without needing another DOM pointer move", (kind) => {
    const { result } = renderHook(() => useLocalDragPreviewVisibility(kind, "card-1"));
    expect(result.current).toBe(true);

    boundaryEvent(FLOATING_DOCK_ZONE_LEAVE_EVENT, kind, "card-1");
    expect(result.current).toBe(false);

    boundaryEvent(FLOATING_DOCK_ZONE_ENTER_EVENT, kind, "card-1");
    expect(result.current).toBe(true);

    boundaryEvent(FLOATING_DOCK_ZONE_LEAVE_EVENT, kind, "card-1");
    expect(result.current).toBe(false);
  });

  it("ignores boundary events for other cards and floating-panel drags", () => {
    const { result } = renderHook(() => useLocalDragPreviewVisibility("note", "card-1"));
    boundaryEvent(FLOATING_DOCK_ZONE_LEAVE_EVENT, "todo", "card-1");
    boundaryEvent(FLOATING_DOCK_ZONE_LEAVE_EVENT, "note", "card-2");
    expect(result.current).toBe(true);

    boundaryEvent(FLOATING_DOCK_ZONE_LEAVE_EVENT, "note", "card-1");
    boundaryEvent(FLOATING_DOCK_ZONE_ENTER_EVENT, "note", "card-1", "floating");
    expect(result.current).toBe(false);
  });

  it("resets after a drop or cancellation so the same card can be dragged again", () => {
    const { result, rerender } = renderHook(
      (id: string | null) => useLocalDragPreviewVisibility("note", id),
      { initialProps: "card-1" as string | null },
    );
    boundaryEvent(FLOATING_DOCK_ZONE_LEAVE_EVENT, "note", "card-1");
    expect(result.current).toBe(false);

    rerender(null);
    boundaryEvent(FLOATING_DOCK_ZONE_LEAVE_EVENT, "note", "card-1");
    expect(result.current).toBe(true);
    rerender("card-1");
    expect(result.current).toBe(true);
  });
});
