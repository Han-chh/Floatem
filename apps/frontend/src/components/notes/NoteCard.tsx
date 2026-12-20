import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type Ref, type UIEventHandler } from "react";
import { formatCompactEditedLabel, useI18n } from "../../lib/i18n";
import { resolveNoteAccentColor, resolveNoteGroup, type NoteCard as NoteCardModel } from "../../lib/models";
import { syncTextareaHeight } from "../../lib/resizeTextarea";
import { isPrimaryShortcut } from "../../lib/isPrimaryShortcut";
import { readPlainTextFromClipboard, writePlainTextToClipboard } from "../../lib/plainTextClipboard";
import { useNotesStore } from "../../store/notesStore";
import { ChevronsUpDownIcon, EditorHeightIcon, PushPinIcon, Trash2Icon, XIcon } from "../icons/AppIcons";
import { FloatingCardSizeButton, type FloatingCardSizeControl } from "../floating-note/FloatingCardSizeButton";
import { Editor, ReadOnlyEditorPreview } from "./Editor";
import { NoteGroupDialog } from "./NoteGroupDialog";

type NoteCardProps = {
  note: NoteCardModel;
  onDelete: (id: string, target: DOMRect) => void;
  dropPreview?: boolean;
  dockInsertionEdge?: "before" | "after" | null;
  isFloatingOut?: boolean;
};

type NoteCardBodyProps = {
  note: NoteCardModel;
  accentColor: string;
  editedLabel: string;
  groupLabel: string;
  hasAssignedGroup: boolean;
  onDelete?: (target: DOMRect) => void;
  onOpenGroupDialog?: () => void;
  onToggleCollapsed?: () => void;
  onUpdateTitle?: (value: string) => void;
  onUpdateContent?: (value: NoteCardModel["content"]) => void;
  titleRef?: Ref<HTMLTextAreaElement>;
  instantToolbar?: boolean;
  isDraggingPlaceholder?: boolean;
  isDropTargetPreview?: boolean;
  preview?: boolean;
  actionVariant?: "delete" | "dock";
  desktopPinned?: boolean;
  onToggleDesktopPinned?: () => void;
  floatingLayout?: boolean;
  sizeControl?: FloatingCardSizeControl;
  onHeightLimitChange?: (height: number | null) => void;
  scrollGuideContent?: NoteCardModel["content"];
  onGuideScroll?: UIEventHandler<HTMLDivElement>;
};

function colorWithAlpha(color: string, alpha: string) {
  return /^#[\da-f]{6}$/i.test(color) ? `${color}${alpha}` : color;
}

function getNoteCardSurface(accentColor: string, hasAssignedGroup: boolean) {
  const surface = "linear-gradient(180deg, var(--theme-card-start), var(--theme-card-end))";
  if (!hasAssignedGroup) {
    return surface;
  }

  const tint = colorWithAlpha(accentColor, "18");
  return `linear-gradient(140deg, ${tint}, transparent 65%), ${surface}`;
}

function getNoteGroupStyle(accentColor: string, hasAssignedGroup: boolean): CSSProperties {
  return hasAssignedGroup
    ? ({ "--card-group-accent": accentColor, "--note-group-accent": accentColor } as CSSProperties)
    : {};
}

const FLOATING_NOTE_EDIT_TARGET_SELECTOR =
  'button,input,textarea,select,[contenteditable="true"],[role="textbox"],[data-floating-note-edit-region="true"]';

function isFloatingNoteEditTarget(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest(FLOATING_NOTE_EDIT_TARGET_SELECTOR));
}

function NoteCardBody({
  note,
  accentColor,
  editedLabel,
  groupLabel,
  hasAssignedGroup,
  onDelete,
  onOpenGroupDialog,
  onToggleCollapsed,
  onUpdateTitle,
  onUpdateContent,
  titleRef,
  instantToolbar = false,
  isDraggingPlaceholder = false,
  isDropTargetPreview = false,
  preview = false,
  actionVariant = "delete",
  desktopPinned = false,
  onToggleDesktopPinned,
  floatingLayout = false,
  onHeightLimitChange,
  sizeControl,
  scrollGuideContent,
  onGuideScroll,
}: NoteCardBodyProps) {
  const { t } = useI18n();
  const reduceMotion = useReducedMotion();
  const isInteractive = !preview;
  const isDockAction = actionVariant === "dock";
  const headerRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const isScrollPractice = Boolean(scrollGuideContent);
  const isEditorExtended = !isScrollPractice && Boolean(note.extendedEditor);
  const toggleExtendedEditor = useNotesStore((state) => state.toggleExtendedEditor);
  const editorHeightLabel = isEditorExtended ? t.notes.useScrollingEditor : t.notes.useExtendedEditor;

  useLayoutEffect(() => {
    const header = headerRef.current;
    const body = bodyRef.current;
    if (!header || !body || note.collapsed) return;
    const toolbar = body.querySelector<HTMLElement>('[data-action="note-rich-toolbar"]');

    const updateEditorHeight = () => {
      if (header.offsetWidth === 0) return;
      const controlsHeight = header.offsetHeight + (toolbar?.offsetHeight ?? 0);
      const editorMaxHeight = Math.max(44, controlsHeight * 2);
      body.style.setProperty("--note-editor-max-height", `${editorMaxHeight}px`);
      const card = header.parentElement;
      const cardStyle = card ? getComputedStyle(card) : null;
      const borderHeight = cardStyle
        ? (parseFloat(cardStyle.borderTopWidth) || 0) + (parseFloat(cardStyle.borderBottomWidth) || 0)
        : 0;
      onHeightLimitChange?.(isEditorExtended ? null : controlsHeight + editorMaxHeight + borderHeight);
      body.style.setProperty(
        "--note-editor-min-height",
        `calc(var(--note-card-requested-height, 0px) - ${controlsHeight + borderHeight}px - var(--note-body-bottom-inset, 12px))`,
      );
    };

    updateEditorHeight();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateEditorHeight);
    observer.observe(header);
    if (toolbar) observer.observe(toolbar);
    return () => observer.disconnect();
  }, [isEditorExtended, isScrollPractice, note.collapsed, onHeightLimitChange]);

  const titleHistory = useRef<{ current: string; undo: string[]; redo: string[] }>({
    current: note.title, undo: [], redo: [],
  });

  useEffect(() => {
    if (titleHistory.current.current !== note.title) {
      titleHistory.current = { current: note.title, undo: [], redo: [] };
    }
  }, [note.id, note.title]);

  const updateTitle = (value: string) => {
    const history = titleHistory.current;
    if (value !== history.current) {
      history.undo.push(history.current);
      if (history.undo.length > 100) history.undo.shift();
      history.current = value;
      history.redo = [];
    }
    onUpdateTitle?.(value);
  };

  const handleTitleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    const element = event.currentTarget;
    if (isPrimaryShortcut(event, "a")) {
      event.preventDefault();
      element.select();
    } else if (isPrimaryShortcut(event, "c")) {
      event.preventDefault();
      void writePlainTextToClipboard(element.value.slice(element.selectionStart, element.selectionEnd));
    } else if (isPrimaryShortcut(event, "x")) {
      event.preventDefault();
      const start = element.selectionStart;
      const end = element.selectionEnd;
      const original = element.value;
      if (start === end) return;
      void writePlainTextToClipboard(original.slice(start, end)).then((copied) => {
        if (!copied || !element.isConnected || element.value !== original) return;
        updateTitle(original.slice(0, start) + original.slice(end));
        requestAnimationFrame(() => {
          if (document.activeElement === element) element.setSelectionRange(start, start);
        });
      });
    } else if (isPrimaryShortcut(event, "v")) {
      event.preventDefault();
      const start = element.selectionStart;
      const end = element.selectionEnd;
      const original = element.value;
      void readPlainTextFromClipboard().then((text) => {
        if (!text || !element.isConnected || document.activeElement !== element || element.value !== original) return;
        updateTitle(original.slice(0, start) + text + original.slice(end));
        requestAnimationFrame(() => {
          if (document.activeElement === element) element.setSelectionRange(start + text.length, start + text.length);
        });
      });
    } else if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "z") {
      event.preventDefault();
      const history = titleHistory.current;
      const source = event.shiftKey ? history.redo : history.undo;
      const destination = event.shiftKey ? history.undo : history.redo;
      const value = source.pop();
      if (value === undefined) return;
      destination.push(history.current);
      history.current = value;
      onUpdateTitle?.(value);
      requestAnimationFrame(() => {
        if (document.activeElement === element) element.setSelectionRange(value.length, value.length);
      });
    }
  };

  return (
    <>
      {hasAssignedGroup && !isDraggingPlaceholder ? (
        <div
          aria-hidden="true"
          className="note-group-card-rail pointer-events-none absolute inset-y-4 left-0 w-[3px] rounded-r-full"
          style={{ backgroundColor: colorWithAlpha(accentColor, "85") }}
        />
      ) : null}

      {isDropTargetPreview ? (
        <div className="pointer-events-none absolute inset-[3px] rounded-[25px] border-2 border-[rgba(31,168,122,0.82)] bg-[rgba(31,168,122,0.05)] shadow-[0_0_0_4px_rgba(31,168,122,0.14)]" />
      ) : null}

      <div ref={headerRef} className={`note-card-header relative px-3 pt-2.5 ${note.collapsed ? "pb-3" : "pb-1"} ${isDraggingPlaceholder ? "opacity-0" : ""}`}>
        <div className="note-card-header-grid">
          <div className="note-card-title-row">
            <div className="note-card-title-block" data-floating-note-edit-region="true">
              {preview ? (
                <div className="note-title-field wrap-anywhere min-h-8 px-2 py-1.5 type-note-title tracking-[-0.01em] text-[var(--dark-text)]">
                  {note.title || t.notes.untitled}
                </div>
              ) : (
                <textarea
                  ref={titleRef}
                  id={`note-title-${note.id}`}
                  aria-label={t.notes.titleAria}
                  data-action="note-title"
                  rows={1}
                  value={note.title}
                  onChange={(event) => updateTitle(event.currentTarget.value)}
                  onKeyDown={handleTitleKeyDown}
                  onPointerDown={(event) => event.stopPropagation()}
                  placeholder={t.notes.untitled}
                  className="note-title-input note-title-field textarea-reset wrap-anywhere min-h-8 w-full px-2 py-1.5 type-note-title tracking-[-0.01em] text-[var(--dark-text)] outline-none placeholder:text-[var(--muted)]"
                />
              )}
            </div>
          </div>

          <div className={`note-card-meta ${floatingLayout ? "note-card-meta--floating" : ""}`}>
            <div className={`note-card-chip-group ${floatingLayout ? "note-card-chip-group--floating" : ""}`}>
              <button
                type="button"
                aria-label={t.notes.changeGroup}
                data-action="note-group"
                className="note-group-chip card-control inline-flex items-center gap-1.5"
                onPointerDown={isInteractive ? (event) => event.stopPropagation() : undefined}
                onClick={isInteractive ? onOpenGroupDialog : undefined}
              >
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: hasAssignedGroup ? accentColor : "var(--border-strong)" }}
                />
                <span className="min-w-0 truncate">{groupLabel}</span>
              </button>
              <span className="note-secondary-chip whitespace-nowrap text-[var(--muted)]">
                {editedLabel}
              </span>
            </div>

            <div className={`note-card-actions ${floatingLayout ? "note-card-actions--floating" : ""}`}>
              {isInteractive && !note.collapsed && (
                <button
                  type="button"
                  data-action="note-editor-height"
                  data-tooltip={editorHeightLabel}
                  aria-label={t.notes.extendedEditor}
                  aria-pressed={isEditorExtended}
                  className="note-card-action-button card-control rounded-[6px]"
                  onPointerDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onClick={() => toggleExtendedEditor(note.id)}
                >
                  <EditorHeightIcon extended={isEditorExtended} size={14} />
                </button>
              )}
              {sizeControl && <FloatingCardSizeButton {...sizeControl} />}
              {onToggleDesktopPinned ? (
                <motion.button
                  type="button"
                  aria-label={desktopPinned ? t.common.removeFromDesktop : t.common.keepOnDesktop}
                  aria-pressed={desktopPinned}
                  data-action="desktop-pin"
                  data-tooltip={desktopPinned ? t.common.removeFromDesktop : t.common.keepOnDesktop}
                  className="note-card-action-button card-control relative rounded-[6px]"
                  whileHover={{ y: -1.5, scale: 1.03 }}
                  whileTap={{ scale: 0.97 }}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={onToggleDesktopPinned}
                >
                  <span
                    aria-hidden="true"
                    data-desktop-pin-indicator
                    data-active={desktopPinned}
                    className="desktop-pin-indicator"
                  >
                    <PushPinIcon active={desktopPinned} size={14} />
                  </span>
                </motion.button>
              ) : null}
              <motion.button
                type="button"
                aria-label={t.notes.collapse}
                data-action="note-collapse"
                data-tooltip={note.collapsed ? t.notes.open : t.notes.fold}
                className="note-card-action-button card-control relative rounded-[6px]"
                whileHover={isInteractive ? { y: -1.5, scale: 1.03 } : undefined}
                whileTap={isInteractive ? { scale: 0.97 } : undefined}
                onPointerDown={isInteractive ? (event) => event.stopPropagation() : undefined}
                onClick={onToggleCollapsed}
              >
                <ChevronsUpDownIcon size={13} />
              </motion.button>
              <motion.button
                type="button"
                data-action={isDockAction ? "dock" : "delete"}
                aria-label={isDockAction ? t.common.close : t.notes.delete}
                data-tooltip={isDockAction ? t.common.close : t.notes.delete}
                data-tooltip-shift="left"
                className="note-card-action-button card-control relative rounded-[6px]"
                whileHover={isInteractive ? { y: -1.5, scale: 1.03 } : undefined}
                whileTap={isInteractive ? { scale: 0.97 } : undefined}
                onPointerDown={isInteractive ? (event) => event.stopPropagation() : undefined}
                onClick={
                  onDelete
                    ? (event) => onDelete(event.currentTarget.getBoundingClientRect())
                    : undefined
                }
              >
                {isDockAction ? <XIcon size={13} /> : <Trash2Icon size={13} />}
              </motion.button>
            </div>
          </div>
        </div>
      </div>

      <AnimatePresence initial={false}>
      {note.collapsed ? null : (
        <motion.div
          key="note-body"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ type: "tween", duration: reduceMotion || preview ? 0 : 0.18, ease: [0.2, 0, 0, 1] }}
          style={{ overflow: "hidden" }}
          className={`relative ${isDraggingPlaceholder ? "opacity-0" : ""}`}
          data-floating-note-edit-region="true"
        >
          <div ref={bodyRef} className="note-card-body" data-extended-editor={isEditorExtended || undefined}>
          {preview ? (
            <ReadOnlyEditorPreview key={`${note.id}:${note.updatedAt}`} content={note.content} />
          ) : (
            <Editor
              key={isScrollPractice ? "scroll-guide" : undefined}
              content={scrollGuideContent ?? note.content}
              onScroll={onGuideScroll}
              attachedToolbar
              instantToolbar={instantToolbar}
              noteId={note.id}
              onChange={(value) => {
                if (!isScrollPractice) onUpdateContent?.(value);
              }}
            />
          )}
          </div>
        </motion.div>
      )}
      </AnimatePresence>
    </>
  );
}

export function NoteCardPreview({
  note,
  width,
  minHeight,
}: {
  note: NoteCardModel;
  width?: number;
  minHeight?: number;
}) {
  const { language, t } = useI18n();
  const groups = useNotesStore((state) => state.groups);
  const editedLabel = formatCompactEditedLabel(note.updatedAt, language);
  const accentColor = resolveNoteAccentColor(note, groups);
  const assignedGroup = resolveNoteGroup(note, groups);
  const hasAssignedGroup = Boolean(assignedGroup);
  const groupLabel = assignedGroup?.name ?? t.notes.noGroup;

  return (
    <div
      data-card-grouped={hasAssignedGroup}
      data-note-grouped={hasAssignedGroup}
      className="content-card-classic note-card paper-card cq-card relative overflow-hidden rounded-[28px] border"
      style={{
        ...getNoteGroupStyle(accentColor, hasAssignedGroup),
        background: getNoteCardSurface(accentColor, hasAssignedGroup),
        borderColor: hasAssignedGroup ? colorWithAlpha(accentColor, "40") : undefined,
        width: width ?? undefined,
        minHeight,
      }}
    >
      <NoteCardBody
        note={note}
        accentColor={accentColor}
        editedLabel={editedLabel}
        groupLabel={groupLabel}
        hasAssignedGroup={hasAssignedGroup}
        preview
      />
    </div>
  );
}

export function FloatingNoteCard({
  note,
  width,
  onBeginDrag,
  onDock,
  onContentEdited,
  onHeightLimitChange,
  desktopPinned = false,
  onToggleDesktopPinned,
  sizeControl,
  scrollGuideContent,
  onGuideScroll,
  minHeight,
}: {
  note: NoteCardModel;
  width?: number;
  onBeginDrag: () => void;
  onDock: () => void;
  onContentEdited?: () => void;
  onHeightLimitChange?: (height: number | null) => void;
  desktopPinned?: boolean;
  onToggleDesktopPinned?: () => void;
  minHeight?: number;
  sizeControl?: FloatingCardSizeControl;
  scrollGuideContent?: NoteCardModel["content"];
  onGuideScroll?: UIEventHandler<HTMLDivElement>;
}) {
  const { language, t } = useI18n();
  const groups = useNotesStore((state) => state.groups);
  const toggleCollapsed = useNotesStore((state) => state.toggleCollapsed);
  const updateCardTitle = useNotesStore((state) => state.updateCardTitle);
  const updateCardContent = useNotesStore((state) => state.updateCardContent);
  const [isGroupDialogOpen, setIsGroupDialogOpen] = useState(false);
  const titleRef = useRef<HTMLTextAreaElement | null>(null);
  const cardRef = useRef<HTMLElement | null>(null);
  const editedLabel = formatCompactEditedLabel(note.updatedAt, language);
  const accentColor = resolveNoteAccentColor(note, groups);
  const assignedGroup = resolveNoteGroup(note, groups);
  const hasAssignedGroup = Boolean(assignedGroup);
  const groupLabel = assignedGroup?.name ?? t.notes.noGroup;

  useLayoutEffect(() => {
    if (titleRef.current) {
      syncTextareaHeight(titleRef.current);
    }
  }, [note.id, note.title, width]);

  return (
    <>
      <motion.article
        ref={cardRef}
        data-no-window-drag="true"
        aria-label={t.notes.reorder}
        data-testid="note-card"
        data-note-card-id={note.id}
        data-card-grouped={hasAssignedGroup}
        data-note-grouped={hasAssignedGroup}
        className="content-card-classic note-card paper-card cq-card relative overflow-hidden rounded-[28px] border cursor-grab active:cursor-grabbing"
        style={{
          ...getNoteGroupStyle(accentColor, hasAssignedGroup),
          background: getNoteCardSurface(accentColor, hasAssignedGroup),
          borderColor: hasAssignedGroup ? colorWithAlpha(accentColor, "40") : undefined,
          width: width ?? undefined,
          minHeight,
          "--note-card-requested-height": `${minHeight ?? 0}px`,
        } as CSSProperties}
        onPointerDownCapture={(event) => {
          if (event.button !== 0) {
            return;
          }

          if (isFloatingNoteEditTarget(event.target)) {
            return;
          }

          // Defer to next microtask so the WebView finishes processing
          // the pointer event before the native drag loop starts.
          // Starting the drag loop during the capture phase otherwise
          // crashes the WebView content process.
          Promise.resolve().then(() => onBeginDrag());
        }}
      >
        <NoteCardBody
          note={note}
          accentColor={accentColor}
          editedLabel={editedLabel}
          groupLabel={groupLabel}
          hasAssignedGroup={hasAssignedGroup}
          onDelete={onDock}
          onOpenGroupDialog={() => setIsGroupDialogOpen(true)}
          onToggleCollapsed={() => toggleCollapsed(note.id)}
          onUpdateTitle={(value) => {
            updateCardTitle(note.id, value);
            onContentEdited?.();
          }}
          onUpdateContent={(value) => {
            updateCardContent(note.id, value);
            onContentEdited?.();
          }}
          instantToolbar
          titleRef={titleRef}
          actionVariant="dock"
          desktopPinned={desktopPinned}
          onToggleDesktopPinned={onToggleDesktopPinned}
          sizeControl={sizeControl}
          scrollGuideContent={scrollGuideContent}
          onGuideScroll={onGuideScroll}
          floatingLayout
          onHeightLimitChange={onHeightLimitChange}
        />
      </motion.article>

      <NoteGroupDialog noteId={note.id} isOpen={isGroupDialogOpen} onClose={() => setIsGroupDialogOpen(false)} />
    </>
  );
}

export function NoteCard({
  note,
  onDelete,
  dropPreview = false,
  dockInsertionEdge = null,
  isFloatingOut = false,
}: NoteCardProps) {
  const { language, t } = useI18n();
  const hasFloated = useNotesStore((state) => state.floatingCardIds.includes(note.id));
  const groups = useNotesStore((state) => state.groups);
  const toggleCollapsed = useNotesStore((state) => state.toggleCollapsed);
  const updateCardTitle = useNotesStore((state) => state.updateCardTitle);
  const updateCardContent = useNotesStore((state) => state.updateCardContent);
  const [isGroupDialogOpen, setIsGroupDialogOpen] = useState(false);
  const titleRef = useRef<HTMLTextAreaElement | null>(null);
  const cardRef = useRef<HTMLElement | null>(null);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: note.id,
  });

  const setArticleRef = (node: HTMLElement | null) => {
    cardRef.current = node;
    setNodeRef(node);
  };

  useLayoutEffect(() => {
    if (titleRef.current) {
      syncTextareaHeight(titleRef.current);
    }
  }, [note.id, note.title]);

  const editedLabel = formatCompactEditedLabel(note.updatedAt, language);
  const accentColor = resolveNoteAccentColor(note, groups);
  const assignedGroup = resolveNoteGroup(note, groups);
  const hasAssignedGroup = Boolean(assignedGroup);
  const groupLabel = assignedGroup?.name ?? t.notes.noGroup;

  return (
    <>
      <motion.article
        ref={setArticleRef}
        layout={false}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        whileHover={
          !isDragging
            ? {
                boxShadow: "var(--shadow-card)",
              }
            : undefined
        }
        transition={{ type: "tween", duration: 0.1, ease: "linear" }}
        style={{
          ...getNoteGroupStyle(accentColor, hasAssignedGroup),
          background: isDragging ? "transparent" : getNoteCardSurface(accentColor, hasAssignedGroup),
          borderColor: isDragging ? "transparent" : hasAssignedGroup ? colorWithAlpha(accentColor, "40") : undefined,
          boxShadow: isDragging ? "none" : undefined,
          outline: isDragging ? "none" : undefined,
          // Keep the sortable slot in the list, but never leave the source
          // card's surface behind the DragOverlay while it is being moved.
          visibility: isDragging || isFloatingOut || hasFloated ? "hidden" : undefined,
          transform: CSS.Transform.toString(transform),
          transition,
        }}
        {...attributes}
        {...listeners}
        data-no-window-drag="true"
        aria-label={t.notes.reorder}
        data-testid="note-card"
        data-note-card-id={note.id}
        data-dock-entity-id={note.id}
        data-card-grouped={hasAssignedGroup}
        data-note-grouped={hasAssignedGroup}
        data-dragging={isDragging}
        className={`content-card-classic note-card paper-card cq-card mx-1 relative overflow-hidden rounded-[28px] border cursor-grab active:cursor-grabbing ${
          isDragging ? "border-transparent bg-transparent shadow-none" : ""
        }`}
      >
        <NoteCardBody
          note={note}
          accentColor={accentColor}
          editedLabel={editedLabel}
          groupLabel={groupLabel}
          hasAssignedGroup={hasAssignedGroup}
          onDelete={(target) => onDelete(note.id, cardRef.current?.getBoundingClientRect() ?? target)}
          onOpenGroupDialog={() => setIsGroupDialogOpen(true)}
          onToggleCollapsed={() => toggleCollapsed(note.id)}
          onUpdateTitle={(value) => updateCardTitle(note.id, value)}
          onUpdateContent={(value) => updateCardContent(note.id, value)}
          titleRef={titleRef}
          instantToolbar
          isDraggingPlaceholder={isDragging}
          isDropTargetPreview={dropPreview}
        />
        {dockInsertionEdge ? (
          <div
            aria-hidden="true"
            data-testid="note-dock-insertion-line"
            data-edge={dockInsertionEdge}
            className={`pointer-events-none absolute left-3 right-3 z-30 h-[3px] rounded-full bg-[rgb(31,168,122)] shadow-[0_0_0_3px_rgba(31,168,122,0.16)] ${
              dockInsertionEdge === "before" ? "top-[1px]" : "bottom-[1px]"
            }`}
          />
        ) : null}
      </motion.article>

      <NoteGroupDialog noteId={note.id} isOpen={isGroupDialogOpen} onClose={() => setIsGroupDialogOpen(false)} />
    </>
  );
}
