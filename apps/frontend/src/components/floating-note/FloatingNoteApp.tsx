import type { DragPreviewPayload, FloatingCardScreenPlacement } from "@floatem/native-bridge";
import { motion } from "framer-motion";
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Descendant } from "slate";
import {
  closeFloatingCard,
  getFloatingCardScreenPlacement,
  loadAllData,
  reportFrontendReady,
  resizeFloatingCard,
  saveTodos,
  setEditableInputActive,
  setFloatingCardDesktopPinned,
  setTextCompositionActive,
  startFloatingCardDrag,
} from "../../hooks/usePlatform";
import { useAutoSave } from "../../hooks/useAutoSave";
import { useTheme } from "../../hooks/useTheme";
import { FLOATING_CARD_STATE_EVENT } from "../../lib/dragPreview";
import { useI18n } from "../../lib/i18n";
import { getFloatemBridge, type FloatingCardGuideState } from "../../lib/nativeBridge";
import {
  createEmptyNotesDocument,
  createEmptyTodosDocument,
  createNoteCard,
  createNoteGroup,
  createTodoGroup,
  normalizeTheme,
} from "../../lib/models";
import { useSettingsStore } from "../../store/settingsStore";
import { useNotesStore } from "../../store/notesStore";
import { useTodosStore } from "../../store/todosStore";
import { FloatingNoteCard, NoteCardPreview } from "../notes/NoteCard";
import { FloatingTodoItem, TodoItemPreview } from "../todos/TodoItem";
import { FloatingCardSizeButton } from "./FloatingCardSizeButton";

declare global {
  interface Window {
    __FLOATEM_FLOATING_CARD_STATE__?: DragPreviewPayload | null;
    __FLOATEM_FLOATING_CARD_GUIDE__?: FloatingCardGuideState | null;
  }
}

const FLOATING_TODO_COMPLETE_DOCK_DELAY_MS = 220;
const FLOATING_DIALOG_VIEWPORT_SIZE = {
  width: 480,
  height: 680,
};
const FLOATING_DIALOG_GAP_PX = 12;
const MAX_FLOATING_CARD_CONTENT_SCALE = 1.65;
const COMPACT_CARD_SIZE = 30;
const NOTE_BODY_BOTTOM_INSET = 12;

const FLOATING_DIALOG_BACKDROP_SELECTOR = ".floatem-modal-backdrop";
const EDITABLE_TARGET_SELECTOR = 'input,textarea,select,[contenteditable="true"],[role="textbox"]';
const FLOATING_CARD_GUIDE_EVENT = "floatem:floating-card-guide";
const FLOATING_WINDOW_THEME_EVENT = "floatem:floating-window-theme";
const FLOATING_GUIDE_PROMPT_MARGIN = 10;
const FLOATING_GUIDE_TARGET_CLEARANCE = 10;
type FloatingDialogSide = "left" | "right";

type FloatingGuideRect = Pick<DOMRect, "bottom" | "height" | "left" | "right" | "top" | "width">;

export function getFloatingGuidePromptPosition(
  target: FloatingGuideRect,
  prompt: Pick<DOMRect, "height" | "width">,
  viewport: { height: number; width: number },
) {
  const right = Math.max(FLOATING_GUIDE_PROMPT_MARGIN, viewport.width - prompt.width - FLOATING_GUIDE_PROMPT_MARGIN);
  const bottom = Math.max(FLOATING_GUIDE_PROMPT_MARGIN, viewport.height - prompt.height - FLOATING_GUIDE_PROMPT_MARGIN);
  const candidates = [
    { left: FLOATING_GUIDE_PROMPT_MARGIN, top: bottom },
    { left: FLOATING_GUIDE_PROMPT_MARGIN, top: FLOATING_GUIDE_PROMPT_MARGIN },
    { left: right, top: bottom },
    { left: right, top: FLOATING_GUIDE_PROMPT_MARGIN },
  ];
  const protectedTarget = {
    bottom: target.bottom + FLOATING_GUIDE_TARGET_CLEARANCE,
    left: target.left - FLOATING_GUIDE_TARGET_CLEARANCE,
    right: target.right + FLOATING_GUIDE_TARGET_CLEARANCE,
    top: target.top - FLOATING_GUIDE_TARGET_CLEARANCE,
  };
  const overlapArea = ({ left, top }: { left: number; top: number }) => {
    const overlapWidth = Math.max(0, Math.min(left + prompt.width, protectedTarget.right) - Math.max(left, protectedTarget.left));
    const overlapHeight = Math.max(0, Math.min(top + prompt.height, protectedTarget.bottom) - Math.max(top, protectedTarget.top));
    return overlapWidth * overlapHeight;
  };

  return candidates.find((candidate) => overlapArea(candidate) === 0) ?? candidates.reduce((best, candidate) =>
    overlapArea(candidate) < overlapArea(best) ? candidate : best,
  );
}

function FloatingCardGuideOverlay({
  guide,
  showLaunchAtLoginDialog,
  noteCollapsed,
}: {
  guide: FloatingCardGuideState | null;
  showLaunchAtLoginDialog: boolean;
  noteCollapsed: boolean;
}) {
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);
  const [shellRect, setShellRect] = useState<DOMRect | null>(null);
  const promptRef = useRef<HTMLElement>(null);
  const [promptPosition, setPromptPosition] = useState<{ left: number; top: number } | null>(null);
  const isPinTarget = Boolean(
    guide && (guide.phase === "pin" || guide.phase === "unpin") && !showLaunchAtLoginDialog,
  );
  const isDragTarget = guide?.phase === "drag" && !showLaunchAtLoginDialog;
  const isResizeTarget = guide?.phase === "resize" && !showLaunchAtLoginDialog;
  const isDesktopTarget = guide?.phase === "desktop" && !showLaunchAtLoginDialog;
  const displayTitle = guide?.title;
  const { language } = useI18n();
  const needsUnfold = guide?.phase === "scroll" && noteCollapsed;
  const displayInstruction = needsUnfold
    ? (language === "zh-CN" ? "先点击高亮按钮展开正文。" : "Click the highlighted button to unfold the note.")
    : guide?.instruction;
  // The launch-at-login prompt already explains the required choice. Drawing the
  // floating-card tour above its expanded window creates a second, oversized
  // transparent layer and anchors the tour card below the visible card.
  const isVisible = Boolean(guide) && !showLaunchAtLoginDialog;

  useEffect(() => {
    if (!isVisible) {
      setTargetRect(null);
      setShellRect(null);
      return;
    }

    const selector = guide?.phase === "drag"
        ? '[data-testid="floating-card-shell"]'
        : guide?.phase === "desktop"
          ? '[data-testid="floating-card-shell"]'
        : guide?.phase === "resize"
          ? '[data-action="floating-card-resize"]'
        : guide?.phase === "close"
        ? '[data-action="dock"]'
        : guide?.phase === "compact"
          ? '[data-action="floating-card-compact"]'
        : guide?.phase === "scroll"
          ? (needsUnfold ? '[data-action="note-collapse"]' : '[data-action="note-rich-editor"]')
        : '[data-action="desktop-pin"] [data-desktop-pin-indicator]';
    const update = () => {
      const target = document.querySelector<HTMLElement>(selector);
      const shell = document.querySelector<HTMLElement>('[data-testid="floating-card-shell"]');
      setTargetRect(target?.getBoundingClientRect() ?? null);
      setShellRect(shell?.getBoundingClientRect() ?? null);
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [guide, isVisible, needsUnfold]);

  useLayoutEffect(() => {
    const prompt = promptRef.current;
    if (!prompt || !shellRect || !targetRect) return;

    const updatePromptPosition = () => {
      setPromptPosition(getFloatingGuidePromptPosition(
        {
          top: targetRect.top - shellRect.top,
          bottom: targetRect.bottom - shellRect.top,
          left: targetRect.left - shellRect.left,
          right: targetRect.right - shellRect.left,
          width: targetRect.width,
          height: targetRect.height,
        },
        { height: prompt.offsetHeight, width: prompt.offsetWidth },
        { height: shellRect.height, width: shellRect.width },
      ));
    };
    updatePromptPosition();

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updatePromptPosition);
    observer.observe(prompt);
    return () => observer.disconnect();
  }, [shellRect, targetRect]);

  if (!isVisible || !shellRect || typeof document === "undefined") {
    return null;
  }

  const targetOffset = targetRect
    ? {
        height: targetRect.height + (isPinTarget ? 14 : 10),
        left: targetRect.left - shellRect.left - (isPinTarget ? 7 : 5),
        top: targetRect.top - shellRect.top - (isPinTarget ? 7 : 5),
        width: targetRect.width + (isPinTarget ? 14 : 10),
      }
    : null;

  return (
    <motion.div
      key={guide?.phase}
      data-floating-guide-overlay
      className="pointer-events-none absolute inset-0 z-[190] overflow-hidden"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
    >
          {targetOffset ? (
            <motion.div
              data-floating-guide-highlight
              data-floating-guide-pin-ring={isPinTarget ? "true" : undefined}
              data-floating-guide-drag-ring={isDragTarget ? "true" : undefined}
              data-floating-guide-resize-ring={isResizeTarget ? "true" : undefined}
              data-floating-guide-desktop-ring={isDesktopTarget ? "true" : undefined}
              className={`absolute border-2 border-[#ff4f3d] shadow-[0_0_0_5px_rgba(255,79,61,0.22),0_8px_24px_rgba(61,49,34,0.2)] ${
                isPinTarget
                  ? "rounded-full"
                  : isDragTarget || isDesktopTarget
                    ? "rounded-[26px]"
                    : isResizeTarget
                      ? "rounded-[10px]"
                      : "rounded-[30px]"
              }`}
              style={targetOffset}
              animate={{
                opacity: [0.72, 1, 0.72],
                boxShadow: [
                  "0 0 0 3px rgba(255,79,61,0.18), 0 8px 24px rgba(61,49,34,0.16)",
                  "0 0 0 7px rgba(255,79,61,0.3), 0 8px 24px rgba(61,49,34,0.22)",
                  "0 0 0 3px rgba(255,79,61,0.18), 0 8px 24px rgba(61,49,34,0.16)",
                ],
              }}
              transition={{ duration: 1.05, repeat: Infinity }}
            />
          ) : null}
          <motion.aside
            ref={promptRef}
            role="dialog"
            aria-label={displayTitle ?? ""}
            data-floating-guide-prompt
            style={promptPosition && targetRect ? { ...promptPosition, bottom: "auto" } : undefined}
            className="floatem-dialog absolute bottom-2.5 left-2.5 w-[min(184px,calc(100%-20px))] rounded-[12px] border border-[#ffb49e] bg-[#fffaf8] px-2.5 py-1.5 shadow-[0_10px_22px_rgba(61,49,34,0.18)]"
            initial={{ opacity: 0, x: -8, y: 5, scale: 0.96 }}
            animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
            exit={{ opacity: 0, x: 6, scale: 0.97 }}
            transition={{ duration: 0.22 }}
          >
            <div className="flex items-center gap-2">
              <motion.span
                aria-hidden="true"
                className="h-2 w-2 shrink-0 rounded-full bg-[#ff7a59]"
                animate={{ boxShadow: ["0 0 0 0 rgba(255,122,89,.4)", "0 0 0 7px rgba(255,122,89,0)"] }}
                transition={{ duration: 1.15, repeat: Infinity }}
              />
              <div className="min-w-0">
                <p className="text-[10px] font-bold leading-4 text-[#8f553d]">{displayTitle}</p>
                <p data-floating-guide-instruction className="whitespace-normal text-[9px] font-semibold leading-4 text-[var(--muted)]">
                  {displayInstruction}
                </p>
              </div>
            </div>
          </motion.aside>
    </motion.div>
  );
}

function readInitialState() {
  if (typeof window === "undefined") {
    return null;
  }

  return window.__FLOATEM_FLOATING_CARD_STATE__ ?? null;
}

function isEditableTarget(target: EventTarget | null) {
  return target instanceof HTMLElement && Boolean(target.closest(EDITABLE_TARGET_SELECTOR));
}

function getCardReference(payload: DragPreviewPayload) {
  return payload.kind === "note"
    ? { kind: "note" as const, id: payload.note.id }
    : { kind: "todo" as const, id: payload.todo.id };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function getMinimumCardSize(payload: DragPreviewPayload | null) {
  if (!payload) return { width: 1, height: 1 };
  // A card dragged from the list may inherit the full height of a long note.
  // Restored windows supply their saved minimum explicitly.
  return payload.minimumSize ?? {
    width: payload.size.width,
    height: Math.min(payload.size.height, payload.kind === "note" ? 420 : 200),
  };
}

function getInitialCardSize(payload: DragPreviewPayload | null) {
  const minimum = getMinimumCardSize(payload);
  return {
    width: Math.max(minimum.width, payload?.size.width ?? 1),
    height: payload?.minimumSize ? Math.max(payload.size.height, minimum.height) : minimum.height,
  };
}
function getFloatingCardContentScale(
  size: { width: number; height: number },
  minimumSize: { width: number; height: number },
  widthOnly = false,
) {
  const widthScale = size.width / Math.max(1, minimumSize.width);
  const heightScale = size.height / Math.max(1, minimumSize.height);

  const availableScale = widthOnly ? widthScale : Math.min(widthScale, heightScale);
  return Math.min(MAX_FLOATING_CARD_CONTENT_SCALE, Math.max(1, availableScale));
}

function chooseFloatingDialogSideFromPlacement(
  screenPlacement: FloatingCardScreenPlacement | null,
): FloatingDialogSide | null {
  if (!screenPlacement) {
    return null;
  }

  const { availableFrame, cardFrame } = screenPlacement;
  if (
    !isFiniteNumber(availableFrame.left) ||
    !isFiniteNumber(availableFrame.width) ||
    !isFiniteNumber(cardFrame.left) ||
    !isFiniteNumber(cardFrame.width)
  ) {
    return null;
  }

  const requiredSpace = FLOATING_DIALOG_VIEWPORT_SIZE.width + FLOATING_DIALOG_GAP_PX;
  const rightSpace = availableFrame.left + availableFrame.width - (cardFrame.left + cardFrame.width);
  return rightSpace >= requiredSpace ? "right" : "left";
}

function chooseFloatingDialogSide(cardScreenLeft: number, cardWidth: number): FloatingDialogSide {
  if (typeof window === "undefined") {
    return "right";
  }

  const screen = window.screen as Screen & { availLeft?: number };
  const screenLeft = Number(screen.availLeft ?? 0);
  const screenWidth = Number(window.screen.availWidth);
  if (!Number.isFinite(screenWidth) || screenWidth <= 0 || !Number.isFinite(cardScreenLeft)) {
    return "right";
  }

  const requiredSpace = FLOATING_DIALOG_VIEWPORT_SIZE.width + FLOATING_DIALOG_GAP_PX;
  const rightSpace = screenLeft + screenWidth - (cardScreenLeft + cardWidth);
  if (rightSpace >= requiredSpace) {
    return "right";
  }

  return "left";
}

function getDialogHorizontalAnchor(side: FloatingDialogSide) {
  return side === "left" ? "right" : "left";
}

function createPreviewNoteCard(payload: Extract<DragPreviewPayload, { kind: "note" }>) {
  return createNoteCard({
    ...payload.note,
    content: Array.isArray(payload.note.content) ? (payload.note.content as Descendant[]) : undefined,
    createdAt: payload.note.updatedAt,
  });
}

export function FloatingNoteApp() {
  const [hostTheme, setHostTheme] = useState<ReturnType<typeof normalizeTheme>>();
  useTheme({ override: hostTheme, syncWithHost: false });
  const initialPayload = readInitialState();
  const [payload, setPayload] = useState<DragPreviewPayload | null>(initialPayload);
  const [regularCardSize, setRegularCardSize] = useState(() => getInitialCardSize(initialPayload));
  const [isCompact, setIsCompact] = useState(false);
  const [noteHeightLimit, setNoteHeightLimit] = useState<number | null>(null);
  const [usesAutomaticHeight, setUsesAutomaticHeight] = useState(false);
  const userResizedHeightRef = useRef(false);
  const [frameSize, setFrameSize] = useState(() => initialPayload?.size ?? { width: 1, height: 1 });
  const [isDesktopPinned, setIsDesktopPinned] = useState(() => Boolean(initialPayload?.desktopPinned));
  const [showDesktopBackgroundGuide, setShowDesktopBackgroundGuide] = useState(false);
  const [hasOpenDialog, setHasOpenDialog] = useState(false);
  const [dialogSide, setDialogSide] = useState<FloatingDialogSide>("right");
  const [hydrationState, setHydrationState] = useState<"loading" | "ready" | "fallback">("loading");
  const [floatingGuide, setFloatingGuide] = useState<FloatingCardGuideState | null>(
    () => window.__FLOATEM_FLOATING_CARD_GUIDE__ ?? null,
  );
  const contentRef = useRef<HTMLElement | null>(null);
  const syncedFrameSizeRef = useRef(frameSize);
  const initializedCardRef = useRef<string | null>(null);
  const isDialogOpenRef = useRef(false);
  const lastDialogSideRef = useRef<FloatingDialogSide>("right");
  const completeDockTimerRef = useRef<number | null>(null);
  const desktopPinRequestRef = useRef(0);
  const confirmedDesktopPinRef = useRef<boolean | null>(null);
  const dialogStateRequestRef = useRef(0);
  const hasEditableFocusRef = useRef(false);
  const isTextComposingRef = useRef(false);
  const minimumCardSizeRef = useRef(getMinimumCardSize(initialPayload));
  const resizeSessionRef = useRef<{
    didResize: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    startWidth: number;
    startHeight: number;
  } | null>(null);
  const { language, t } = useI18n();
  const noteCards = useNotesStore((state) => state.cards);
  const todoItems = useTodosStore((state) => state.todos);
  const currentNoteCollapsed = payload?.kind === "note"
    ? noteCards.find((card) => card.id === payload.note.id)?.collapsed ?? payload.note.collapsed
    : false;
  const regularCardHeight = currentNoteCollapsed || usesAutomaticHeight ? 1 : regularCardSize.height;
  const contentScale = getFloatingCardContentScale(
    { width: regularCardSize.width, height: regularCardHeight },
    getMinimumCardSize(payload),
    currentNoteCollapsed,
  );
  const visibleRegularHeight = noteHeightLimit !== null
    ? Math.min(regularCardHeight, noteHeightLimit * contentScale + NOTE_BODY_BOTTOM_INSET)
    : regularCardHeight;
  const cardWidth = isCompact ? COMPACT_CARD_SIZE : regularCardSize.width;
  const cardHeight = isCompact ? COMPACT_CARD_SIZE : visibleRegularHeight;

  useAutoSave();

  useEffect(() => {
    return () => {
      if (completeDockTimerRef.current !== null) {
        window.clearTimeout(completeDockTimerRef.current);
      }

      hasEditableFocusRef.current = false;
      isTextComposingRef.current = false;
      void setEditableInputActive(false);
      void setTextCompositionActive(false);
    };
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }

    const handleFocusIn = (event: FocusEvent) => {
      if (isEditableTarget(event.target)) {
        hasEditableFocusRef.current = true;
        void setEditableInputActive(true);
      }
    };

    const handleFocusOut = (event: FocusEvent) => {
      if (isEditableTarget(event.target)) {
        if (isEditableTarget(event.relatedTarget)) {
          return;
        }

        hasEditableFocusRef.current = false;
        if (isTextComposingRef.current) {
          return;
        }

        void setEditableInputActive(false);
        void setTextCompositionActive(false);
      }
    };

    const handleCompositionStart = (event: CompositionEvent) => {
      if (isEditableTarget(event.target)) {
        hasEditableFocusRef.current = true;
        isTextComposingRef.current = true;
        void setEditableInputActive(true);
        void setTextCompositionActive(true);
      }
    };

    const handleCompositionEnd = (event: CompositionEvent) => {
      if (isEditableTarget(event.target)) {
        isTextComposingRef.current = false;
        void setTextCompositionActive(false);
        if (!hasEditableFocusRef.current) {
          void setEditableInputActive(false);
        }
      }
    };

    document.addEventListener("focusin", handleFocusIn, true);
    document.addEventListener("focusout", handleFocusOut, true);
    document.addEventListener("compositionstart", handleCompositionStart, true);
    document.addEventListener("compositionend", handleCompositionEnd, true);

    return () => {
      document.removeEventListener("focusin", handleFocusIn, true);
      document.removeEventListener("focusout", handleFocusOut, true);
      document.removeEventListener("compositionstart", handleCompositionStart, true);
      document.removeEventListener("compositionend", handleCompositionEnd, true);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    // Ensure html/body/#root are fully transparent with no margins or overflow
    // that could create visible window edges around the card.
    const html = document.documentElement;
    const body = document.body;
    const root = document.getElementById("root");

    html.dataset.floatemFloatingCardWindow = "true";
    html.style.background = "transparent";
    html.style.backgroundColor = "transparent";
    html.style.overflow = "hidden";
    body.style.background = "transparent";
    body.style.backgroundColor = "transparent";
    body.style.overflow = "hidden";
    body.style.margin = "0";
    body.style.padding = "0";
    if (root) {
      root.style.background = "transparent";
      root.style.backgroundColor = "transparent";
      root.style.overflow = "hidden";
    }

    return () => {
      delete html.dataset.floatemFloatingCardWindow;
      html.style.background = "";
      html.style.backgroundColor = "";
      html.style.overflow = "";
      body.style.background = "";
      body.style.backgroundColor = "";
      body.style.overflow = "";
      body.style.margin = "";
      body.style.padding = "";
      if (root) {
        root.style.background = "";
        root.style.backgroundColor = "";
        root.style.overflow = "";
      }
    };
  }, []);

  useEffect(() => {
    const handleGuideState = (event: Event) => {
      const guide = (event as CustomEvent<FloatingCardGuideState | null>).detail ?? null;
      window.__FLOATEM_FLOATING_CARD_GUIDE__ = guide;
      setFloatingGuide(guide);
    };
    window.addEventListener(FLOATING_CARD_GUIDE_EVENT, handleGuideState as EventListener);
    return () => window.removeEventListener(FLOATING_CARD_GUIDE_EVENT, handleGuideState as EventListener);
  }, []);

  useEffect(() => {
    if (!payload) {
      return;
    }

    const cardKey = payload.kind === "note" ? `note:${payload.note.id}` : `todo:${payload.todo.id}`;
    const isInitialPayload = initializedCardRef.current !== cardKey;
    initializedCardRef.current = cardKey;
    syncedFrameSizeRef.current = payload.size;
    minimumCardSizeRef.current = getMinimumCardSize(payload);
    if (isInitialPayload) {
      setIsCompact(false);
      setNoteHeightLimit(null);
      setUsesAutomaticHeight(false);
      userResizedHeightRef.current = false;
      setRegularCardSize(getInitialCardSize(payload));
    }
    setFrameSize(payload.size);
    setIsDesktopPinned(confirmedDesktopPinRef.current ?? Boolean(payload.desktopPinned));
  }, [payload]);

  useEffect(() => {
    if (!payload || typeof window === "undefined") {
      return;
    }

    const node = contentRef.current;
    if (!node) {
      return;
    }

    let animationFrame: number | null = null;
    const syncMeasuredSize = () => {
      animationFrame = null;
      const rect = node.getBoundingClientRect();
      const measuredContentSize = {
        width: Math.max(cardWidth, Math.ceil(rect.width || cardWidth)),
        height: Math.max(cardHeight, Math.ceil(rect.height || cardHeight)),
      };
      const nextSize = hasOpenDialog
        ? {
            width: Math.max(
              measuredContentSize.width,
              cardWidth + FLOATING_DIALOG_GAP_PX + FLOATING_DIALOG_VIEWPORT_SIZE.width,
            ),
            height: Math.max(measuredContentSize.height, FLOATING_DIALOG_VIEWPORT_SIZE.height),
          }
        : measuredContentSize;
      const lastSize = syncedFrameSizeRef.current;
      const isUnchanged =
        Math.abs(nextSize.width - lastSize.width) < 1 && Math.abs(nextSize.height - lastSize.height) < 1;

      if (isUnchanged) {
        return;
      }

      syncedFrameSizeRef.current = nextSize;
      setFrameSize(nextSize);
      void resizeFloatingCard({
        ...nextSize,
        anchor: "top",
        horizontalAnchor: getDialogHorizontalAnchor(lastDialogSideRef.current),
        ...(isCompact ? { compact: true } : {}),
        ...(isCompact || currentNoteCollapsed || nextSize.height < (payload.minimumSize ?? payload.size).height
          ? { allowBelowMinimum: true }
          : {}),
      });
    };

    const scheduleSync = () => {
      if (animationFrame !== null) {
        return;
      }

      animationFrame = window.requestAnimationFrame(syncMeasuredSize);
    };

    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            scheduleSync();
          });

    observer?.observe(node);
    scheduleSync();

    return () => {
      observer?.disconnect();
      if (animationFrame !== null) {
        window.cancelAnimationFrame(animationFrame);
      }
    };
  }, [cardHeight, cardWidth, currentNoteCollapsed, dialogSide, hasOpenDialog, isCompact, payload]);

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }

    const syncDialogState = () => {
      const isOpen = Boolean(document.body.querySelector(FLOATING_DIALOG_BACKDROP_SELECTOR));
      if (isOpen && !isDialogOpenRef.current && payload) {
        const cardRect = contentRef.current?.getBoundingClientRect();
        const cardScreenLeft = Number(window.screenX) + (cardRect?.left ?? 0);
        const measuredWidth = Math.ceil(cardRect?.width || cardWidth);
        const requestId = dialogStateRequestRef.current + 1;
        dialogStateRequestRef.current = requestId;
        lastDialogSideRef.current = "right";
        setDialogSide("right");

        void getFloatingCardScreenPlacement()
          .catch(() => null)
          .then((placement) => {
            if (dialogStateRequestRef.current !== requestId || !isDialogOpenRef.current) {
              return;
            }

            const nextSide =
              chooseFloatingDialogSideFromPlacement(placement) ??
              chooseFloatingDialogSide(cardScreenLeft, measuredWidth);
            lastDialogSideRef.current = nextSide;
            setDialogSide(nextSide);
            setHasOpenDialog(true);
          });
      } else if (!isOpen) {
        dialogStateRequestRef.current += 1;
        setHasOpenDialog(false);
      }
      isDialogOpenRef.current = isOpen;
    };

    syncDialogState();

    const observer = new MutationObserver(syncDialogState);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
    });

    return () => {
      observer.disconnect();
    };
  }, [cardWidth, payload]);

  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }

    const html = document.documentElement;
    html.dataset.floatemFloatingDialogSide = dialogSide;
    html.style.setProperty("--floatem-floating-card-width", `${cardWidth}px`);
    html.style.setProperty("--floatem-floating-dialog-width", `${FLOATING_DIALOG_VIEWPORT_SIZE.width}px`);
    html.style.setProperty("--floatem-floating-dialog-gap", `${FLOATING_DIALOG_GAP_PX}px`);

    return () => {
      delete html.dataset.floatemFloatingDialogSide;
      html.style.removeProperty("--floatem-floating-card-width");
      html.style.removeProperty("--floatem-floating-dialog-width");
      html.style.removeProperty("--floatem-floating-dialog-gap");
    };
  }, [cardWidth, dialogSide]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const handleState = (event: Event) => {
      const detail = (event as CustomEvent<DragPreviewPayload | null>).detail;
      const nextPayload = detail ?? window.__FLOATEM_FLOATING_CARD_STATE__ ?? null;
      // A replay of the same payload must not replace an active editor with its loading preview.
      setPayload((current) => JSON.stringify(current) === JSON.stringify(nextPayload) ? current : nextPayload);
    };

    window.addEventListener(FLOATING_CARD_STATE_EVENT, handleState as EventListener);

    return () => {
      window.removeEventListener(FLOATING_CARD_STATE_EVENT, handleState as EventListener);
    };
  }, []);

  useEffect(() => {
    const handleTheme = (event: Event) => {
      setHostTheme(normalizeTheme((event as CustomEvent<string>).detail));
    };
    window.addEventListener(FLOATING_WINDOW_THEME_EVENT, handleTheme);
    return () => window.removeEventListener(FLOATING_WINDOW_THEME_EVENT, handleTheme);
  }, []);

  useEffect(() => {
    // The native host replays the current payload and guide only after this
    // acknowledgement. Keep this effect after both event-listener effects so
    // the first floating-window guide cannot disappear into the mount race.
    void reportFrontendReady();
  }, []);

  useEffect(() => {
    if (!payload) {
      useNotesStore.getState().initialize(createEmptyNotesDocument());
      useTodosStore.getState().initialize(createEmptyTodosDocument());
      setHydrationState("loading");
      return;
    }

    let isCancelled = false;

    setHydrationState("loading");

    const hydrateFromPayload = () => {
      useSettingsStore.getState().hydrateSettings({
        language: payload.language === "en" ? "en" : "zh-CN",
        timeZone: payload.kind === "todo" ? payload.timeZone : undefined,
        timeFormat: payload.kind === "todo" ? payload.timeFormat : undefined,
        enableParticles: false,
      });

      if (payload.kind === "note") {
        useNotesStore.getState().initialize({
          cards: [createPreviewNoteCard(payload)],
          groups: payload.groups.map((group) =>
            createNoteGroup({
              ...group,
              createdAt: payload.note.updatedAt,
              updatedAt: payload.note.updatedAt,
            }),
          ),
        });
        useTodosStore.getState().initialize(createEmptyTodosDocument());
        return;
      }

      useTodosStore.getState().initialize({
        items: [payload.todo],
        groups: payload.groups.map((group) =>
          createTodoGroup({
            ...group,
            createdAt: payload.todo.createdAt,
            updatedAt: payload.todo.createdAt,
          }),
        ),
      });
      useNotesStore.getState().initialize(createEmptyNotesDocument());
    };

    void loadAllData()
      .then(({ notes, todos, settings }) => {
        if (isCancelled) {
          return;
        }

        useSettingsStore.getState().hydrateSettings({
          ...settings,
          language: payload.language === "en" ? "en" : "zh-CN",
          timeZone: payload.kind === "todo" ? payload.timeZone : settings.timeZone,
          timeFormat: payload.kind === "todo" ? payload.timeFormat : settings.timeFormat,
          enableParticles: false,
        });
        useNotesStore.getState().initialize(notes);
        useTodosStore.getState().initialize(todos);
        setHydrationState("ready");
      })
      .catch((error) => {
        console.error("Floatem failed to load floating card data.", error);
        if (isCancelled) {
          return;
        }

        hydrateFromPayload();
        setHydrationState("fallback");
      });

    return () => {
      isCancelled = true;
    };
  }, [payload]);

  if (!payload) {
    return <div className="h-screen w-screen bg-transparent" />;
  }

  const cardReference = getCardReference(payload);
  const note =
    payload.kind === "note"
      ? noteCards.find((card) => card.id === payload.note.id) ?? createPreviewNoteCard(payload)
      : null;
  const todo =
    payload.kind === "todo"
      ? todoItems.find((item) => item.id === payload.todo.id) ?? payload.todo
      : null;
  const isInteractive = hydrationState === "ready" && (payload.kind === "note" ? Boolean(note) : Boolean(todo));
  const contentSize = {
    width: regularCardSize.width / contentScale,
    height: visibleRegularHeight / contentScale,
  };
  const cardOffsetLeft =
    hasOpenDialog && dialogSide === "left"
      ? FLOATING_DIALOG_VIEWPORT_SIZE.width + FLOATING_DIALOG_GAP_PX
      : 0;
  const floatingCardCornerRadius = isCompact ? 11 : payload.kind === "todo" ? 18 : 28;
  const sizeControl = {
    toggle: () => {
      setIsCompact(!isCompact);
      if (isCompact && floatingGuide?.phase === "compact") {
        void getFloatemBridge().completeFloatingCardGuide?.("compact").catch(() => {});
      }
    },
  };
  const scrollGuideContent = floatingGuide?.phase === "scroll"
    ? Array.from({ length: 32 }, (_, index) => ({
        type: "paragraph" as const,
        children: [{ text: language === "zh-CN"
          ? `第 ${index + 1} 行 · 在正文区域滚动，查看更多内容。`
          : `Line ${index + 1} · Scroll inside the editor to read more.` }],
      }))
    : undefined;

  const handleDock = () => {
    if (completeDockTimerRef.current !== null) {
      window.clearTimeout(completeDockTimerRef.current);
      completeDockTimerRef.current = null;
    }

    void closeFloatingCard(cardReference);
  };

  const handleDesktopPinToggle = async () => {
    const nextPinned = !isDesktopPinned;
    const requestID = desktopPinRequestRef.current + 1;
    desktopPinRequestRef.current = requestID;
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setIsDesktopPinned(nextPinned);
    try {
      const result = await setFloatingCardDesktopPinned(cardReference, nextPinned);
      if (desktopPinRequestRef.current !== requestID) {
        return;
      }

      const confirmedPinned = Boolean(result.pinned);
      confirmedDesktopPinRef.current = confirmedPinned;
      setIsDesktopPinned(confirmedPinned);
      if (window.__FLOATEM_FLOATING_CARD_STATE__) {
        window.__FLOATEM_FLOATING_CARD_STATE__ = {
          ...window.__FLOATEM_FLOATING_CARD_STATE__,
          desktopPinned: confirmedPinned,
        };
      }
      if (result.requiresLaunchAtLogin) {
        setShowDesktopBackgroundGuide(true);
      }
    } catch {
      if (desktopPinRequestRef.current === requestID) {
        const restoredPinned = !nextPinned;
        confirmedDesktopPinRef.current = restoredPinned;
        setIsDesktopPinned(restoredPinned);
      }
    }
  };

  const handleContentEdited = () => {
    // The launch frame comes from the original card bounds. After an edit,
    // let the text determine the height unless the user chose a height.
    if (!userResizedHeightRef.current) setUsesAutomaticHeight(true);
  };

  const updateUserSize = (clientX: number, clientY: number) => {
    const session = resizeSessionRef.current;
    if (!session) return;
    const deltaX = clientX - session.startX;
    const deltaY = clientY - session.startY;
    const minimum = minimumCardSizeRef.current;
    const nextSize = {
      width: Math.max(minimum.width, Math.round(session.startWidth + deltaX)),
      height: Math.max(Math.min(minimum.height, session.startHeight), Math.round(session.startHeight + deltaY)),
    };
    session.didResize ||= nextSize.width !== session.startWidth
      || (!currentNoteCollapsed && nextSize.height !== session.startHeight);
    if (currentNoteCollapsed) {
      setRegularCardSize((size) => ({ ...size, width: nextSize.width }));
      return;
    }
    if (nextSize.height !== session.startHeight) {
      userResizedHeightRef.current = true;
      setUsesAutomaticHeight(false);
    }
    if (usesAutomaticHeight && !userResizedHeightRef.current) {
      setRegularCardSize((size) => ({ ...size, width: nextSize.width }));
      return;
    }
    setRegularCardSize(nextSize);
    if (payload.kind === "note") return;
    setFrameSize(nextSize);
    syncedFrameSizeRef.current = nextSize;
    void resizeFloatingCard({
      ...nextSize,
      anchor: "top",
      horizontalAnchor: "left",
      ...(nextSize.height < (payload.minimumSize ?? payload.size).height ? { allowBelowMinimum: true } : {}),
    });
  };

  const handleToggleTodo = (id: string, nextDone: boolean) => {
    useTodosStore.getState().toggleTodo(id);

    if (completeDockTimerRef.current !== null) {
      window.clearTimeout(completeDockTimerRef.current);
      completeDockTimerRef.current = null;
    }

    if (!nextDone) {
      return;
    }

    completeDockTimerRef.current = window.setTimeout(() => {
      completeDockTimerRef.current = null;
      const { todos, groups } = useTodosStore.getState();

      void saveTodos({ items: todos, groups }).finally(() => {
        void closeFloatingCard(cardReference);
      });
    }, FLOATING_TODO_COMPLETE_DOCK_DELAY_MS);
  };

  return (
    <main
      data-floating-card-ready={hydrationState !== "loading" ? "" : undefined}
      className="bg-transparent overflow-hidden"
      style={{
        // Keep the composited WebView surface clipped to the card while it is
        // resized. The larger native frame is only needed for in-card dialogs.
        // Otherwise it leaves a translucent rectangle after a card shrinks.
        borderRadius: floatingCardCornerRadius,
        height: frameSize.height,
        width: frameSize.width,
      }}
    >
      <article
        ref={contentRef}
        data-testid="floating-card-shell"
        data-floating-card-compact={isCompact}
        data-floating-card-dialog-side={hasOpenDialog ? dialogSide : "none"}
        className="relative"
        style={{
          width: cardWidth,
          minHeight: cardHeight,
          marginLeft: cardOffsetLeft,
        }}
      >
        {isCompact && (
          <div style={{ width: COMPACT_CARD_SIZE, height: COMPACT_CARD_SIZE }}>
            <FloatingCardSizeButton
              {...sizeControl}
              compactKind={payload.kind}
              guideActive={floatingGuide?.phase === "compact"}
              onBeginDrag={() => void startFloatingCardDrag(cardReference)}
            />
          </div>
        )}
        <div
          hidden={isCompact}
          data-testid="floating-card-scaled-content"
          data-floating-card-content-scale={contentScale.toFixed(3)}
          className="floating-card-scaled-content"
          style={{
            width: contentSize.width,
            minHeight: contentSize.height,
            zoom: contentScale === 1 ? undefined : contentScale,
            "--note-body-bottom-inset": `${NOTE_BODY_BOTTOM_INSET / contentScale}px`,
            "--todo-text-max-height": `${156 / contentScale}px`,
          } as CSSProperties}
        >
          {payload.kind === "note" && note && isInteractive ? (
            <FloatingNoteCard
              note={note}
              onHeightLimitChange={setNoteHeightLimit}
              width={contentSize.width}
              minHeight={contentSize.height}
              onBeginDrag={() => void startFloatingCardDrag(cardReference)}
              onDock={handleDock}
              onContentEdited={handleContentEdited}
              desktopPinned={isDesktopPinned}
              onToggleDesktopPinned={handleDesktopPinToggle}
              sizeControl={sizeControl}
              scrollGuideContent={scrollGuideContent}
              onGuideScroll={scrollGuideContent ? (event) => {
                if (event.currentTarget.scrollTop > 0) {
                  void getFloatemBridge().completeFloatingCardGuide?.("scroll").catch(() => {});
                }
              } : undefined}
            />
          ) : payload.kind === "todo" && todo && isInteractive ? (
            <FloatingTodoItem
              todo={todo}
              width={contentSize.width}
              minHeight={contentSize.height}
              order={payload.order}
              onBeginDrag={() => void startFloatingCardDrag(cardReference)}
              onDock={handleDock}
              onContentEdited={handleContentEdited}
              onToggle={handleToggleTodo}
              desktopPinned={isDesktopPinned}
              onToggleDesktopPinned={handleDesktopPinToggle}
              sizeControl={sizeControl}
            />
          ) : payload.kind === "note" ? (
            <div
              role="button"
              tabIndex={0}
              aria-label={t.notes.reorder}
              className="relative cursor-grab active:cursor-grabbing"
              style={{ width: contentSize.width, height: contentSize.height }}
              onPointerDown={() => {
                void startFloatingCardDrag(cardReference);
              }}
            >
              <NoteCardPreview
                note={createPreviewNoteCard(payload)}
                width={contentSize.width}
                minHeight={contentSize.height}
              />
            </div>
          ) : (
            <div
              role="button"
              tabIndex={0}
              aria-label={t.todos.reorder}
              className="relative cursor-grab active:cursor-grabbing"
              style={{ width: contentSize.width, height: contentSize.height }}
              onPointerDown={() => {
                void startFloatingCardDrag(cardReference);
              }}
            >
              <TodoItemPreview todo={payload.todo} width={contentSize.width} order={payload.order} />
            </div>
          )}
        </div>
        {!hasOpenDialog && !isCompact ? (
          <div
            role="separator"
            aria-label={t.common.resizeFloatingCard}
            data-action="floating-card-resize"
            className="absolute bottom-0 right-0 z-40 h-8 w-8 cursor-nwse-resize"
            style={{
              scale: Math.min(contentScale, 1.35),
              clipPath: "polygon(100% 0, 100% 100%, 0 100%)",
              transformOrigin: "bottom right",
            }}
            onPointerDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              resizeSessionRef.current = {
                didResize: false,
                pointerId: event.pointerId,
                startX: event.clientX,
                startY: event.clientY,
                startWidth: cardWidth,
                startHeight: frameSize.height,
              };
              event.currentTarget.setPointerCapture?.(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (resizeSessionRef.current?.pointerId !== event.pointerId) return;
              event.stopPropagation();
              updateUserSize(event.clientX, event.clientY);
            }}
            onPointerUp={(event) => {
              const session = resizeSessionRef.current;
              if (session?.pointerId !== event.pointerId) return;
              updateUserSize(event.clientX, event.clientY);
              resizeSessionRef.current = null;
              event.currentTarget.releasePointerCapture?.(event.pointerId);
              if (session.didResize && floatingGuide?.phase === "resize") {
                void getFloatemBridge().completeFloatingCardGuide?.("resize").catch(() => {});
              }
            }}
            onLostPointerCapture={() => { resizeSessionRef.current = null; }}
          />
        ) : null}
        {showDesktopBackgroundGuide && typeof document !== "undefined"
          ? createPortal(
              <div
                className="floatem-modal-backdrop fixed inset-0 z-[120] flex items-center justify-center bg-[rgba(30,25,21,0.28)] p-5"
                role="presentation"
              >
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label={t.common.widgetGuideAddTitle}
                  data-floating-launch-at-login-dialog
                  className="floatem-dialog paper-panel w-full max-w-[390px] rounded-[24px] p-5 shadow-[0_26px_48px_rgba(30,25,21,0.24)]"
                >
                  <h2 className="font-display text-[21px] font-semibold text-[var(--brown-strong)]">
                    {t.common.widgetGuideAddTitle}
                  </h2>
                  <p className="mt-3 text-[12.5px] leading-6 text-[var(--muted)]">
                    {t.common.widgetGuideAddBody}
                  </p>
                  <div className="mt-5 flex justify-end">
                    <button
                      type="button"
                      className="paper-button rounded-[14px] px-4 py-2.5 text-[12px] font-semibold"
                      onClick={() => setShowDesktopBackgroundGuide(false)}
                    >
                      {t.launchAtLoginPrompt.notNow}
                    </button>
                    <button
                      type="button"
                      className="paper-button paper-button-primary ml-2 rounded-[14px] px-4 py-2.5 text-[12px] font-semibold"
                      onClick={() => {
                        useSettingsStore.getState().setLaunchAtLogin(true);
                        setShowDesktopBackgroundGuide(false);
                      }}
                    >
                      {t.launchAtLoginPrompt.enable}
                    </button>
                  </div>
                </div>
              </div>,
              document.body,
            )
          : null}
        <FloatingCardGuideOverlay
          guide={isCompact ? null : floatingGuide}
          showLaunchAtLoginDialog={showDesktopBackgroundGuide}
          noteCollapsed={currentNoteCollapsed}
        />
      </article>
    </main>
  );
}
