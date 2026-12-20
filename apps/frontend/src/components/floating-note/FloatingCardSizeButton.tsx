import { useRef } from "react";
import { useI18n } from "../../lib/i18n";

export type FloatingCardSizeControl = {
  toggle: () => void;
};

export function FloatingCardSizeButton({
  compactKind,
  toggle,
  onBeginDrag,
  guideActive,
}: FloatingCardSizeControl & {
  compactKind?: "note" | "todo";
  onBeginDrag?: () => void;
  guideActive?: boolean;
}) {
  const pointerStart = useRef<{ x: number; y: number; id: number } | null>(null);
  const didDrag = useRef(false);
  const { t } = useI18n();
  const compact = compactKind !== undefined;
  const label = compact ? t.common.restoreFloatingCardSize : t.common.compactFloatingCard;
  return (
    <button
      type="button"
      data-action="floating-card-compact"
      data-no-window-drag="true"
      data-tooltip={compact ? undefined : label}
      data-compact-guide={guideActive || undefined}
      aria-label={label}
      className={compact
        ? "floating-card-restore paper-icon-button cursor-grab active:cursor-grabbing"
        : "card-control inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[6px]"}
      onPointerDown={onBeginDrag && ((event) => {
        if (event.button !== 0) return;
        didDrag.current = false;
        pointerStart.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
        event.currentTarget.setPointerCapture?.(event.pointerId);
      })}
      onPointerMove={onBeginDrag && ((event) => {
        const start = pointerStart.current;
        if (start?.id !== event.pointerId || Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5) return;
        pointerStart.current = null;
        didDrag.current = true;
        void Promise.resolve().then(onBeginDrag);
      })}
      onLostPointerCapture={() => { pointerStart.current = null; }}
      onClick={(event) => {
        if (!didDrag.current || event.detail === 0) toggle();
      }}
    >
      <svg aria-hidden="true" width={compact ? 18 : 15} height={compact ? 18 : 15} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {compactKind === "todo" ? (
          <>
            <rect x="4" y="3" width="16" height="18" rx="3" fill="var(--theme-action-soft)" />
            <path d="m7.5 9 1.5 1.5 2.5-3M14 9h2.5M7.5 15l1.5 1.5 2.5-3M14 15h2.5" />
          </>
        ) : compactKind === "note" ? (
          <>
            <rect x="3" y="5" width="18" height="14" rx="3" fill="var(--theme-action-soft)" />
            <path d="M7 10h10M7 14h6" />
          </>
        ) : (
          <path d="M19 5l-5 5m0-5v5h5M5 19l5-5m-5 0h5v5" />
        )}
      </svg>
    </button>
  );
}
