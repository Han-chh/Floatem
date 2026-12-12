import { useEffect, useState } from "react";
import type { DragPreviewPayload } from "@floatem/native-bridge";
import { hideDragPreview, showFloatingCard } from "./usePlatform";

export function useFloatingCardDrop(floatingCardIds: readonly string[]) {
  const [isFloatingDrop, setIsFloatingDrop] = useState(false);
  const [pendingCardIds, setPendingCardIds] = useState<string[]>([]);

  useEffect(() => {
    // The bridge reply can arrive before App applies the native floating-card state.
    setPendingCardIds((current) =>
      current.some((id) => floatingCardIds.includes(id))
        ? current.filter((id) => !floatingCardIds.includes(id))
        : current,
    );
  }, [floatingCardIds]);

  const floatCard = (payload: DragPreviewPayload) => {
    const id = payload.kind === "note" ? payload.note.id : payload.todo.id;
    setIsFloatingDrop(true);
    setPendingCardIds((current) => [...current, id]);

    const restoreCard = () => {
      setPendingCardIds((current) => current.filter((cardId) => cardId !== id));
    };

    void showFloatingCard(payload)
      .then((accepted) => {
        if (!accepted) {
          restoreCard();
        }
      })
      .catch(() => {
        restoreCard();
        void hideDragPreview().catch(() => undefined);
      });
  };

  return {
    isFloatingDrop,
    pendingCardIds,
    floatCard,
    resetDropAnimation: () => setIsFloatingDrop(false),
  };
}
