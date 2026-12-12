import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFloatingCardDrop } from "../../src/hooks/useFloatingCardDrop";
import { hideDragPreview, showFloatingCard } from "../../src/hooks/usePlatform";
import { buildNoteDragPreviewPayload, buildTodoDragPreviewPayload } from "../../src/lib/dragPreview";
import { createNoteCard, createTodoItem } from "../../src/lib/models";

vi.mock("../../src/hooks/usePlatform", () => ({
  hideDragPreview: vi.fn(),
  showFloatingCard: vi.fn(),
}));

const preview = {
  groups: [],
  language: "en" as const,
  rect: new DOMRect(0, 0, 240, 80),
  coordinates: { x: 120, y: 40 },
};

const notePayload = buildNoteDragPreviewPayload({
  ...preview,
  note: createNoteCard({ id: "note-1" }),
});
const todoPayload = buildTodoDragPreviewPayload({
  ...preview,
  todo: createTodoItem("Example", { id: "todo-1" }),
  timeZone: "UTC",
  timeFormat: "24h",
});

describe("useFloatingCardDrop", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it.each([
    { id: "note-1", payload: notePayload },
    { id: "todo-1", payload: todoPayload },
  ])("keeps $id hidden and skips the return animation during the handoff", async ({ id, payload }) => {
    let acknowledgeDrop!: (accepted: boolean) => void;
    vi.mocked(showFloatingCard).mockReturnValue(new Promise<boolean>((resolve) => {
      acknowledgeDrop = resolve;
    }));

    const { result, rerender } = renderHook((ids) => useFloatingCardDrop(ids), { initialProps: [] as string[] });
    act(() => result.current.floatCard(payload));

    expect(result.current.isFloatingDrop).toBe(true);
    expect(result.current.pendingCardIds).toEqual([id]);
    expect(showFloatingCard).toHaveBeenCalledWith(payload);
    expect(hideDragPreview).not.toHaveBeenCalled();

    await act(async () => acknowledgeDrop(true));
    expect(result.current.pendingCardIds).toEqual([id]);

    rerender([id]);
    expect(result.current.pendingCardIds).toEqual([]);
    expect(result.current.isFloatingDrop).toBe(true);
    expect(hideDragPreview).not.toHaveBeenCalled();

    act(() => result.current.resetDropAnimation());
    expect(result.current.isFloatingDrop).toBe(false);
  });

  it("restores the source card if the host declines the drop", async () => {
    vi.mocked(showFloatingCard).mockResolvedValue(false);
    const { result } = renderHook(() => useFloatingCardDrop([]));

    act(() => result.current.floatCard(todoPayload));

    await waitFor(() => expect(result.current.pendingCardIds).toEqual([]));
    expect(hideDragPreview).not.toHaveBeenCalled();
  });

  it("restores the source card and cleans up the preview if the bridge rejects the drop", async () => {
    vi.mocked(showFloatingCard).mockRejectedValue(new Error("Floating window could not open"));
    vi.mocked(hideDragPreview).mockResolvedValue();
    const { result } = renderHook(() => useFloatingCardDrop([]));

    act(() => result.current.floatCard(notePayload));

    await waitFor(() => expect(result.current.pendingCardIds).toEqual([]));
    expect(hideDragPreview).toHaveBeenCalledOnce();
  });
});
