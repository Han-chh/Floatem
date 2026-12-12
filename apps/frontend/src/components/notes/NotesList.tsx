import {
  closestCenter,
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { hideDragPreview, showDragPreview } from "../../hooks/usePlatform";
import { useDragPointerTracking } from "../../hooks/useDragPointerTracking";
import { useFloatingCardDrop } from "../../hooks/useFloatingCardDrop";
import { useLocalDragPreviewVisibility } from "../../hooks/useLocalDragPreviewVisibility";
import { buildNoteDragPreviewPayload } from "../../lib/dragPreview";
import { useI18n } from "../../lib/i18n";
import { canUseFloatingNotes } from "../../lib/platformFeatures";
import {
  centerOverlayToCursor,
  readEventCoordinates,
} from "../../lib/dnd/centerOverlayToCursor";
import { resolveDragReorderTarget } from "../../lib/dnd/resolveDragReorderTarget";
import { isCardFullyOutsideViewport, readDockInsertionIndex } from "../../lib/dnd/dockInsertion";
import type { DockZoneEventDetail } from "../../lib/nativeBridge";
import { useParticleField } from "../../hooks/useParticleField";
import { useNotesStore } from "../../store/notesStore";
import { useSettingsStore } from "../../store/settingsStore";
import { ParticleField } from "../feedback/ParticleField";
import { GroupFilterIcon, PlusIcon } from "../icons/AppIcons";
import { ThemeAtmosphere } from "../theme/ThemeAtmosphere";
import { NoteCard, NoteCardPreview } from "./NoteCard";
import { NOTE_FILTER_UNGROUPED_KEY, NoteGroupFilterDialog } from "./NoteGroupFilterDialog";

type NoteGroupFilterState =
  | { mode: "all" }
  | { mode: "custom"; keys: string[] };

export function NotesList({ dockZoneTarget = null }: { dockZoneTarget?: DockZoneEventDetail | null }) {
  const cardScrollRegionRef = useRef<HTMLDivElement>(null);
  const { t, language } = useI18n();
  const cards = useNotesStore((state) => state.cards);
  const groups = useNotesStore((state) => state.groups);
  const floatingCardIds = useNotesStore((state) => state.floatingCardIds);
  const { isFloatingDrop, pendingCardIds, floatCard, resetDropAnimation } = useFloatingCardDrop(floatingCardIds);
  const addCard = useNotesStore((state) => state.addCard);
  const moveCard = useNotesStore((state) => state.moveCard);
  const moveCardToIndex = useNotesStore((state) => state.moveCardToIndex);
  const removeCard = useNotesStore((state) => state.removeCard);
  const enableParticles = useSettingsStore((state) => state.enableParticles);
  const [removingIds, setRemovingIds] = useState<string[]>([]);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const isLocalDragPreviewVisible = useLocalDragPreviewVisibility("note", activeDragId);
  const [activeDragOverId, setActiveDragOverId] = useState<string | null>(null);
  const [activeDragWidth, setActiveDragWidth] = useState<number | null>(null);
  const [dockInsertionIndex, setDockInsertionIndex] = useState<number | null>(null);
  const [isFilterDialogOpen, setIsFilterDialogOpen] = useState(false);
  const [groupFilterState, setGroupFilterState] = useState<NoteGroupFilterState>({ mode: "all" });
  const { bursts, fieldRef, spawnBurst } = useParticleField();
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 4 },
    }),
  );
  const floatingNotesEnabled = canUseFloatingNotes();
  const baseVisibleCards = useMemo(
    () =>
      cards.filter(
        (card) =>
          !removingIds.includes(card.id) &&
          (!floatingNotesEnabled || !floatingCardIds.includes(card.id)),
      ),
    [cards, floatingCardIds, floatingNotesEnabled, removingIds],
  );
  const availableFilterKeys = useMemo(
    () => [NOTE_FILTER_UNGROUPED_KEY, ...groups.map((group) => group.id)],
    [groups],
  );
  const selectedFilterKeys = useMemo(() => {
    if (groupFilterState.mode === "all") {
      return availableFilterKeys;
    }

    return availableFilterKeys.filter((key) => groupFilterState.keys.includes(key));
  }, [availableFilterKeys, groupFilterState]);
  const selectedFilterKeySet = useMemo(() => new Set(selectedFilterKeys), [selectedFilterKeys]);
  const allGroupsSelected = groupFilterState.mode === "all" || selectedFilterKeys.length === availableFilterKeys.length;
  const visibleCards = useMemo(() => {
    if (allGroupsSelected) {
      return baseVisibleCards;
    }

    return baseVisibleCards.filter((card) =>
      selectedFilterKeySet.has(card.groupId ?? NOTE_FILTER_UNGROUPED_KEY),
    );
  }, [allGroupsSelected, baseVisibleCards, selectedFilterKeySet]);
  const activeDragCard =
    visibleCards.find((card) => card.id === activeDragId) ??
    baseVisibleCards.find((card) => card.id === activeDragId) ??
    null;
  const dockVisibleCards = useMemo(
    () => visibleCards.filter((card) => card.id !== dockZoneTarget?.id),
    [dockZoneTarget?.id, visibleCards],
  );
  const {
    coordinates: dragPointerCoordinates,
    getLatestCoordinates: getLatestDragPointerCoordinates,
    syncCoordinates: syncDragPointerCoordinates,
  } = useDragPointerTracking(Boolean(activeDragId));
  const isFilterActive = !allGroupsSelected;

  const resetInteractiveSelectionBeforeFloatingCard = () => {
    if (typeof window === "undefined") {
      return;
    }

    const activeElement = document.activeElement;
    if (
      activeElement instanceof HTMLElement &&
      (activeElement.isContentEditable ||
        activeElement instanceof HTMLInputElement ||
        activeElement instanceof HTMLTextAreaElement)
    ) {
      activeElement.blur();
    }

    window.getSelection()?.removeAllRanges();
  };

  useEffect(() => {
    if (!activeDragId || !dragPointerCoordinates || typeof document === "undefined") {
      setActiveDragOverId(null);
      return;
    }

    const nextTarget =
      document
        .elementsFromPoint(dragPointerCoordinates.x, dragPointerCoordinates.y)
        .map((element) => element.closest("[data-note-card-id]") as HTMLElement | null)
        .find((element) => {
          const id = element?.dataset.noteCardId;
          return Boolean(id && id !== activeDragId);
        })?.dataset.noteCardId ?? null;

    setActiveDragOverId(nextTarget);
  }, [activeDragId, dragPointerCoordinates]);

  useEffect(() => {
    if (
      dockZoneTarget?.kind !== "note" ||
      typeof dockZoneTarget.clientX !== "number" ||
      typeof dockZoneTarget.clientY !== "number"
    ) {
      setDockInsertionIndex(null);
      return;
    }

    const insertionIndex = readDockInsertionIndex({
      clientX: dockZoneTarget.clientX,
      clientY: dockZoneTarget.clientY,
      container: cardScrollRegionRef.current,
      itemSelector: "[data-note-card-id]",
      excludedID: dockZoneTarget.id,
    });
    setDockInsertionIndex(insertionIndex);

    if (insertionIndex !== null && dockZoneTarget.source === "floating") {
      moveCardToIndex(
        dockZoneTarget.id,
        insertionIndex,
        dockVisibleCards.map((card) => card.id),
      );
    }
  }, [dockVisibleCards, dockZoneTarget, moveCardToIndex]);

  useEffect(() => {
    setGroupFilterState((current) => {
      if (current.mode === "all") {
        return current;
      }

      const nextKeys = availableFilterKeys.filter((key) => current.keys.includes(key));
      const isUnchanged =
        nextKeys.length === current.keys.length && nextKeys.every((key, index) => key === current.keys[index]);

      if (nextKeys.length === availableFilterKeys.length) {
        return { mode: "all" };
      }

      return isUnchanged ? current : { mode: "custom", keys: nextKeys };
    });
  }, [availableFilterKeys]);

  const handleAddCard = (target: DOMRect) => {
    const card = addCard();
    if (enableParticles) {
      spawnBurst(target, "paper");
    }
    window.requestAnimationFrame(() => {
      document.getElementById(`note-title-${card.id}`)?.focus();
    });
  };

  const handleDeleteCard = (id: string, target: DOMRect) => {
    if (removingIds.includes(id)) {
      return;
    }

    if (enableParticles) {
      spawnBurst(target, "rose", {
        color: "#ef334f",
        distribution: "single",
      });
    }
    setRemovingIds((current) => [...current, id]);
    window.setTimeout(() => {
      removeCard(id);
      setRemovingIds((current) => current.filter((item) => item !== id));
    }, 220);
  };

  const handleDragStart = (event: DragStartEvent) => {
    resetDropAnimation();
    const activeId = String(event.active.id);
    setActiveDragId(activeId);
    setActiveDragOverId(null);
    setActiveDragWidth(event.active.rect.current.initial?.width ?? null);
    syncDragPointerCoordinates(event.activatorEvent);

    if (!floatingNotesEnabled) {
      return;
    }

    const rect = document.querySelector<HTMLElement>(`[data-note-card-id="${activeId}"]`)?.getBoundingClientRect();
    const coordinates = readEventCoordinates(event.activatorEvent);
    const activeCard = cards.find((card) => card.id === activeId);

    if (!rect || !coordinates || !activeCard) {
      return;
    }

    void showDragPreview(
      buildNoteDragPreviewPayload({
        note: activeCard,
        groups,
        language,
        rect,
        coordinates,
      }),
    );
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const activeId = String(event.active.id);
    const activeCard = cards.find((card) => card.id === activeId) ?? null;
    const isCardFullyOutsideWindow = isCardFullyOutsideViewport(event.active.rect.current.translated);
    const overId = resolveDragReorderTarget({
      activeId,
      eventOverId: event.over ? String(event.over.id) : null,
      previewOverId: activeDragOverId,
    });

    setActiveDragId(null);
    setActiveDragOverId(null);
    setActiveDragWidth(null);

    const latestDragPointerCoordinates = getLatestDragPointerCoordinates();
    const insertionIndex = latestDragPointerCoordinates
      ? readDockInsertionIndex({
          clientX: latestDragPointerCoordinates.x,
          clientY: latestDragPointerCoordinates.y,
          container: cardScrollRegionRef.current,
          itemSelector: "[data-note-card-id]",
          excludedID: activeId,
        })
      : null;

    if (!isCardFullyOutsideWindow && insertionIndex !== null) {
      if (floatingNotesEnabled) {
        void hideDragPreview();
      }
      moveCardToIndex(
        activeId,
        insertionIndex,
        visibleCards.filter((card) => card.id !== activeId).map((card) => card.id),
      );
      return;
    }

    if (isCardFullyOutsideWindow || !overId) {
      if (!floatingNotesEnabled) {
        return;
      }

      const rect = document.querySelector<HTMLElement>(`[data-note-card-id="${activeId}"]`)?.getBoundingClientRect();
      const coordinates = latestDragPointerCoordinates;

      if (activeCard && rect && coordinates) {
        resetInteractiveSelectionBeforeFloatingCard();
        floatCard(
          buildNoteDragPreviewPayload({
            note: activeCard,
            groups,
            language,
            rect,
            coordinates,
          }),
        );
      } else {
        void hideDragPreview();
      }
      return;
    }
    if (floatingNotesEnabled) {
      void hideDragPreview();
    }
    moveCard(activeId, overId);
  };

  const handleApplyGroupFilters = (keys: string[]) => {
    const normalizedKeys = availableFilterKeys.filter((item) => keys.includes(item));

    setGroupFilterState(
      normalizedKeys.length === availableFilterKeys.length
        ? { mode: "all" }
        : { mode: "custom", keys: normalizedKeys },
    );
  };

  return (
    <section className="cq-module flex h-full min-h-0 flex-col gap-2">
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        ref={fieldRef}
        className="relative min-h-0 flex-1"
      >
        <ParticleField bursts={enableParticles ? bursts : []} />

        {visibleCards.length === 0 ? (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="relative flex h-full items-center justify-center rounded-[24px] border border-dashed border-[var(--theme-border)] bg-[var(--theme-inset-start)] px-6 text-center text-[13px] leading-6 text-[var(--muted)]"
          >
            {dockInsertionIndex === 0 ? (
              <div
                aria-hidden="true"
                data-testid="note-dock-insertion-line"
                data-edge="before"
                className="pointer-events-none absolute left-4 right-4 top-4 h-[3px] rounded-full bg-[rgb(31,168,122)] shadow-[0_0_0_3px_rgba(31,168,122,0.16)]"
              />
            ) : null}
            {baseVisibleCards.length === 0 ? t.notes.empty : t.notes.filteredEmpty}
          </motion.div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            onDragCancel={() => {
              setActiveDragId(null);
              setActiveDragOverId(null);
              setActiveDragWidth(null);
              if (floatingNotesEnabled) {
                void hideDragPreview();
              }
            }}
          >
            <SortableContext items={visibleCards.map((card) => card.id)} strategy={verticalListSortingStrategy}>
              <div
                ref={cardScrollRegionRef}
                data-testid="note-card-scroll-region"
                className="paper-scroll relative h-full overflow-y-auto pr-1"
              >
                <ThemeAtmosphere scrollRootRef={cardScrollRegionRef} />
                <div data-theme-scroll-content className="relative z-10 flex flex-col gap-3 pb-1 pt-2">
                  <AnimatePresence>
                    {visibleCards.map((card) => (
                      <NoteCard
                        key={card.id}
                        note={card}
                        onDelete={handleDeleteCard}
                        dropPreview={false}
                        isFloatingOut={pendingCardIds.includes(card.id)}
                        dockInsertionEdge={
                          dockInsertionIndex === 0 && card.id === dockVisibleCards[0]?.id
                            ? "before"
                            : dockInsertionIndex !== null &&
                                dockInsertionIndex > 0 &&
                                card.id === dockVisibleCards[dockInsertionIndex - 1]?.id
                              ? "after"
                              : null
                        }
                      />
                    ))}
                  </AnimatePresence>
                </div>
              </div>
            </SortableContext>
            {!isFloatingDrop && typeof document !== "undefined"
              ? createPortal(
                  <DragOverlay
                    style={{ visibility: isLocalDragPreviewVisible ? "visible" : "hidden" }}
                    modifiers={[centerOverlayToCursor]}
                    dropAnimation={null}
                  >
                    {activeDragCard ? (
                      <NoteCardPreview note={activeDragCard} width={activeDragWidth ?? undefined} />
                    ) : null}
                  </DragOverlay>,
                  document.body,
                )
              : null}
          </DndContext>
        )}
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="paper-card panel-footer mb-1"
      >
        <span className="status-chip type-status-bar-label shrink-0" data-tone="coral">
          {t.notes.cards(visibleCards.length)}
        </span>
        <p className="min-w-0 flex-1 wrap-anywhere type-status-bar-label text-[var(--muted)]">
          {t.notes.dragHint}
        </p>
        <motion.button
          type="button"
          aria-label={t.notes.filterGroups}
          aria-pressed={isFilterActive}
          data-guide="note-filter-open"
          data-tooltip={t.notes.filterGroups}
          data-tooltip-align="left"
          className={`paper-button relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
            isFilterActive
              ? "border-[var(--theme-action-border)] bg-[linear-gradient(180deg,var(--theme-field-start),var(--theme-field-end))] text-[var(--theme-action-text)] shadow-[var(--shadow-button)]"
              : ""
          }`}
          whileHover={{ y: -2, scale: 1.03 }}
          whileTap={{ scale: 0.97 }}
          onClick={() => setIsFilterDialogOpen(true)}
        >
          <GroupFilterIcon size={16} />
          {isFilterActive ? (
            <span className="absolute -right-0.5 -top-0.5 inline-flex min-w-[18px] items-center justify-center rounded-full bg-[var(--brown-strong)] px-1.5 py-0.5 text-[9px] font-bold leading-none text-white shadow-[0_8px_16px_rgba(61,49,34,0.18)]">
              {selectedFilterKeys.length}
            </span>
          ) : null}
        </motion.button>
        <motion.button
          type="button"
          aria-label={t.notes.add}
          data-guide="note-add"
          data-tooltip={t.notes.add}
          data-tooltip-align="left"
          className="paper-button paper-button-primary inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
          whileHover={{ y: -2, scale: 1.03 }}
          whileTap={{ scale: 0.97 }}
          onClick={(event) => handleAddCard(event.currentTarget.getBoundingClientRect())}
        >
          <PlusIcon size={18} />
        </motion.button>
      </motion.div>

      <NoteGroupFilterDialog
        isOpen={isFilterDialogOpen}
        selectedKeys={selectedFilterKeySet}
        onClose={() => setIsFilterDialogOpen(false)}
        onApplySelection={handleApplyGroupFilters}
      />
    </section>
  );
}
