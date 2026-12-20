import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { syncTextareaHeight } from "../../lib/resizeTextarea";
import { useI18n } from "../../lib/i18n";
import { resolveTodoAccentColor, resolveTodoGroup, type TodoItem as TodoItemModel } from "../../lib/models";
import { formatDateKeyInTimeZone, formatTimestampInTimeZone } from "../../lib/timeZoneDate";
import type { TimeFormat } from "../../lib/models";
import { useSettingsStore } from "../../store/settingsStore";
import { useTodosStore } from "../../store/todosStore";
import { CalendarDaysIcon, CheckIcon, PushPinIcon, SquarePenIcon, Trash2Icon, XIcon } from "../icons/AppIcons";
import { TodoGroupDialog } from "./TodoGroupDialog";
import { ReminderPicker } from "./ReminderPicker";
import { FloatingCardSizeButton, type FloatingCardSizeControl } from "../floating-note/FloatingCardSizeButton";

type TodoItemProps = {
  todo: TodoItemModel;
  order?: number;
  onDelete: (id: string, target: DOMRect) => void;
  onEdit?: (todo: TodoItemModel) => void;
  onSelect?: (id: string) => void;
  onToggle: (id: string, nextDone: boolean) => void;
  dropPreview?: boolean;
  dockInsertionEdge?: "before" | "after" | null;
  isSelected?: boolean;
  selectionMode?: boolean;
  isFloatingOut?: boolean;
};

function SelectionCheckbox({
  isSelected,
  label,
  onSelect,
}: {
  isSelected: boolean;
  label: string;
  onSelect?: () => void;
}) {
  return (
    <motion.button
      type="button"
      role="checkbox"
      aria-checked={isSelected}
      aria-label={label}
      data-tooltip={label}
      data-tooltip-align="left"
      className="todo-card-check inline-flex h-7 w-7 shrink-0 items-center justify-center"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={
        onSelect
          ? (event) => {
              event.stopPropagation();
              onSelect();
            }
          : undefined
      }
    >
      <span aria-hidden="true" className="todo-check-face">
        {isSelected ? <CheckIcon size={12} /> : null}
      </span>
    </motion.button>
  );
}

type TodoRowBodyProps = {
  todo: TodoItemModel;
  hasAssignedGroup: boolean;
  order?: number;
  onDelete?: (target: DOMRect) => void;
  onOpenGroupDialog?: () => void;
  onSelect?: () => void;
  onToggle?: (nextDone: boolean) => void;
  preview?: boolean;
  isDraggingPlaceholder?: boolean;
  isDropTargetPreview?: boolean;
  isSelected?: boolean;
  selectionMode?: boolean;
  actionVariant?: "delete" | "dock";
  desktopPinned?: boolean;
  sizeControl?: FloatingCardSizeControl;
  onToggleDesktopPinned?: () => void;
};

function getStatusMeta(todo: TodoItemModel, doneFallbackLabel: string, timeZone: string, timeFormat: TimeFormat) {
  if (todo.done) {
    return {
      label: "done",
      reminderLabel: todo.reminderAt ? formatTimestampInTimeZone(todo.reminderAt, timeZone, "compact", timeFormat) : doneFallbackLabel,
      reminderClass:
        "border-[rgba(150,154,151,0.13)] bg-[rgba(226,230,227,0.34)] text-[rgba(118,123,119,0.68)]",
    };
  }

  if (!todo.reminderAt) {
    return {
      label: "undone",
      reminderLabel: "",
      reminderClass:
        "border-[var(--theme-border)] bg-[var(--theme-field-start)] text-[var(--muted)]",
    };
  }

  if (todo.reminderAt <= Date.now()) {
    return {
      label: "expired",
      reminderLabel: formatTimestampInTimeZone(todo.reminderAt, timeZone, "time", timeFormat),
      reminderClass:
        "border-[rgba(150,154,151,0.24)] bg-[rgba(226,230,227,0.58)] text-[rgba(105,111,107,0.76)]",
    };
  }

  const reminderDateKey = formatDateKeyInTimeZone(new Date(todo.reminderAt), timeZone);
  const todayDateKey = formatDateKeyInTimeZone(new Date(), timeZone);

  if (reminderDateKey < todayDateKey) {
    return {
      label: "overdue",
      reminderLabel: formatTimestampInTimeZone(todo.reminderAt, timeZone, "compact", timeFormat),
      reminderClass:
        "border-[rgba(181,74,77,0.16)] bg-[var(--status-overdue-soft)] text-[var(--status-overdue)]",
    };
  }

  if (reminderDateKey === todayDateKey) {
    return {
      label: "today",
      reminderLabel: formatTimestampInTimeZone(todo.reminderAt, timeZone, "time", timeFormat),
      reminderClass:
        "border-[var(--theme-action-border)] bg-[var(--theme-action-soft)] text-[var(--theme-action-text)]",
    };
  }

  return {
    label: "upcoming",
    reminderLabel: formatTimestampInTimeZone(todo.reminderAt, timeZone, "compact", timeFormat),
    reminderClass:
      "border-[var(--theme-border)] bg-[var(--theme-field-start)] text-[var(--theme-action-text)]",
  };
}

function colorWithAlpha(color: string, alpha: string) {
  return /^#[\da-f]{6}$/i.test(color) ? `${color}${alpha}` : color;
}

const FLOATING_TODO_DRAG_THRESHOLD_PX = 6;
const FLOATING_TODO_INTERACTIVE_SELECTOR =
  'button,a,input,textarea,select,[contenteditable="true"],[role="button"],[role="checkbox"]';

function isFloatingTodoInteractiveTarget(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest(FLOATING_TODO_INTERACTIVE_SELECTOR));
}

function getTodoCardSurface(todo: TodoItemModel, groupAccentColor: string, hasAssignedGroup: boolean) {
  if (todo.done) {
    return undefined;
  }

  const tint = colorWithAlpha(groupAccentColor, "18");
  const base = "linear-gradient(180deg, var(--theme-card-start), var(--theme-card-end))";
  return hasAssignedGroup ? `linear-gradient(140deg, ${tint}, transparent 65%), ${base}` : base;
}

function getTodoGroupStyle(groupAccentColor: string, hasAssignedGroup: boolean): CSSProperties {
  return hasAssignedGroup ? ({ "--card-group-accent": groupAccentColor } as CSSProperties) : {};
}

function TodoRowBody({
  todo,
  hasAssignedGroup,
  order,
  onDelete,
  onOpenGroupDialog,
  onSelect,
  onToggle,
  preview = false,
  isDraggingPlaceholder = false,
  isDropTargetPreview = false,
  isSelected = false,
  selectionMode = false,
  actionVariant = "delete",
  desktopPinned = false,
  onToggleDesktopPinned,
  sizeControl,
}: TodoRowBodyProps) {
  const { t } = useI18n();
  const [, refreshReminderStatus] = useState(0);
  const setReminder = useTodosStore((state) => state.setReminder);
  const groups = useTodosStore((state) => state.groups);
  const timeZone = useSettingsStore((state) => state.timeZone);
  const timeFormat = useSettingsStore((state) => state.timeFormat);
  const status = getStatusMeta(todo, t.todos.doneFallback, timeZone, timeFormat);
  const groupAccentColor = resolveTodoAccentColor(todo, groups);
  const groupLabel = resolveTodoGroup(todo, groups)?.name ?? t.todos.noGroup;
  const reminderButtonLabel = status.label === "undone" ? undefined : status.reminderLabel;
  const completedReminderLabel = todo.done && todo.reminderAt ? status.reminderLabel : null;
  const isInteractive = !preview;
  const canUseItemActions = isInteractive && !selectionMode;
  const isDockAction = actionVariant === "dock";
  const selectionLabel = t.todos.selectTodo(todo.text);
  const canSelectTodo = selectionMode && !todo.done;

  useEffect(() => {
    if (todo.done || !todo.reminderAt) {
      return;
    }

    const delay = todo.reminderAt - Date.now();
    if (delay <= 0 || typeof window === "undefined") {
      return;
    }

    const timer = window.setTimeout(() => refreshReminderStatus((value) => value + 1), delay + 50);
    return () => window.clearTimeout(timer);
  }, [todo.done, todo.reminderAt]);

  return (
    <>
      {hasAssignedGroup && !isDraggingPlaceholder ? (
        <div
          aria-hidden="true"
          className="todo-group-card-rail pointer-events-none absolute inset-y-2 left-0 w-[3px] rounded-r-full"
          style={{ backgroundColor: colorWithAlpha(groupAccentColor, todo.done ? "55" : "85") }}
        />
      ) : null}
      {isDropTargetPreview ? (
        <div className="pointer-events-none absolute inset-[2px] rounded-[18px] border-2 border-[rgba(31,168,122,0.82)] bg-[rgba(31,168,122,0.05)] shadow-[0_0_0_4px_rgba(31,168,122,0.14)]" />
      ) : null}

      <div className={`todo-row-grid relative z-10 pl-1 ${isDraggingPlaceholder ? "opacity-0" : ""}`}>
        <div className={`todo-row-toggle relative ${order ? "gap-1 pl-0" : "justify-center"}`}>
          {order ? (
            <span
              data-testid="todo-order"
              className="relative z-10 min-w-[14px] text-right text-[11px] font-semibold leading-none text-[var(--muted)]"
            >
              {order}
            </span>
          ) : null}
          {canSelectTodo ? (
            <SelectionCheckbox isSelected={isSelected} label={selectionLabel} onSelect={onSelect} />
          ) : selectionMode ? (
            <span aria-hidden="true" className="inline-flex h-7 w-7 shrink-0" />
          ) : (
            <motion.button
              type="button"
              aria-label={todo.done ? t.todos.restoreTask : t.todos.completeTask}
              aria-pressed={todo.done}
              data-action="todo-completion"
              data-tooltip={todo.done ? t.todos.restoreTask : t.todos.completeTask}
              disabled={preview}
              className="todo-card-check relative inline-flex h-6.5 w-6.5 shrink-0 items-center justify-center"
              onPointerDown={canUseItemActions ? (event) => event.stopPropagation() : undefined}
              onClick={
                onToggle
                  ? (event) => {
                      event.stopPropagation();
                      onToggle(!todo.done);
                    }
                  : undefined
              }
            >
              <span aria-hidden="true" className="todo-check-face">
                {todo.done ? <CheckIcon size={12} className="todo-completion-mark" /> : null}
              </span>
            </motion.button>
          )}
        </div>

        <div className="todo-row-text">
          <div className="relative min-w-0">
            <p
              className={`todo-card-text wrap-anywhere pr-1 type-todo-title ${
                todo.done ? "todo-completed-text text-[var(--muted)]" : "text-[var(--dark-text)]"
              }`}
            >
              {todo.text}
            </p>
            {hasAssignedGroup ? (
              <p className="truncate type-metadata-label leading-tight text-[var(--muted)]">{groupLabel}</p>
            ) : null}
          </div>
        </div>

        <div className="todo-row-actions">
          {selectionMode ? null : (
            <>
              {sizeControl && <FloatingCardSizeButton {...sizeControl} />}
              {onToggleDesktopPinned ? (
                <motion.button
                  type="button"
                  aria-label={desktopPinned ? t.common.removeFromDesktop : t.common.keepOnDesktop}
                  aria-pressed={desktopPinned}
                  data-action="desktop-pin"
                  data-tooltip={desktopPinned ? t.common.removeFromDesktop : t.common.keepOnDesktop}
                  className="card-control todo-card-action-button inline-flex shrink-0 items-center justify-center rounded-[6px]"
                  whileHover={{ y: -1.5, scale: 1.06 }}
                  whileTap={{ scale: 0.94 }}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggleDesktopPinned();
                  }}
                >
                  <span
                    aria-hidden="true"
                    data-desktop-pin-indicator
                    data-active={desktopPinned}
                    className="desktop-pin-indicator"
                  >
                    <PushPinIcon active={desktopPinned} size={13.5} />
                  </span>
                </motion.button>
              ) : null}
              <button
                type="button"
                aria-label={t.todos.changeGroup}
                aria-description={groupLabel}
                data-action="todo-group"
                className="card-control todo-card-action-button inline-flex shrink-0 items-center justify-center rounded-[6px]"
                onPointerDown={canUseItemActions ? (event) => event.stopPropagation() : undefined}
                onClick={
                  canUseItemActions && onOpenGroupDialog
                    ? (event) => {
                        event.stopPropagation();
                        onOpenGroupDialog();
                      }
                    : undefined
                }
              >
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: hasAssignedGroup ? groupAccentColor : "var(--border-strong)" }}
                />
              </button>

              {todo.done ? (
                completedReminderLabel ? (
                  <span
                    className="min-w-0 shrink truncate px-1 type-metadata-label text-[var(--muted)]"
                    title={completedReminderLabel}
                  >
                    {completedReminderLabel}
                  </span>
                ) : null
              ) : (
                <ReminderPicker
                  todoTitle={todo.text}
                  todoDateKey={todo.dateKey}
                  reminderAt={todo.reminderAt}
                  timeZone={timeZone}
                  timeFormat={timeFormat}
                  displayValue={reminderButtonLabel}
                  tooltip={status.label === "expired" ? t.todos.reminderExpiredTooltip : undefined}
                  className={status.reminderClass}
                  disabled={preview}
                  onChange={(value) => setReminder(todo.id, value)}
                />
              )}

              <motion.button
                type="button"
                aria-label={isDockAction ? t.common.close : t.todos.delete}
                data-action={isDockAction ? "dock" : "todo-delete"}
                data-tooltip={isDockAction ? t.common.close : t.todos.delete}
                data-tooltip-align="left"
                className="card-control todo-card-action-button inline-flex shrink-0 items-center justify-center rounded-[6px]"
                whileHover={isInteractive ? { y: -1.5, scale: 1.03 } : undefined}
                whileTap={isInteractive ? { scale: 0.97 } : undefined}
                onPointerDown={isInteractive ? (event) => event.stopPropagation() : undefined}
                onClick={
                  onDelete
                    ? (event) => {
                        event.stopPropagation();
                        onDelete(event.currentTarget.getBoundingClientRect());
                      }
                    : undefined
                }
              >
                {isDockAction ? <XIcon size={12.5} /> : <Trash2Icon size={12.5} />}
              </motion.button>
            </>
          )}
        </div>
      </div>

    </>
  );
}

export function TodoItemPreview({ todo, width, order }: { todo: TodoItemModel; width?: number; order?: number }) {
  const groups = useTodosStore((state) => state.groups);
  const groupAccentColor = resolveTodoAccentColor(todo, groups);
  const hasAssignedGroup = Boolean(resolveTodoGroup(todo, groups));
  return (
    <div
      data-card-grouped={hasAssignedGroup}
      data-todo-status={todo.done ? "done" : "active"}
      className="content-card-classic todo-card paper-card cq-card relative h-full w-full overflow-hidden rounded-[18px] px-2 py-1.25"
      style={{
        ...getTodoGroupStyle(groupAccentColor, hasAssignedGroup),
        background: getTodoCardSurface(todo, groupAccentColor, hasAssignedGroup),
        borderColor: hasAssignedGroup ? colorWithAlpha(groupAccentColor, "40") : undefined,
        width: width ? `${width}px` : "100%",
      }}
    >
      <TodoRowBody todo={todo} order={order} hasAssignedGroup={hasAssignedGroup} preview />
    </div>
  );
}

export function FloatingTodoItem({
  todo,
  width,
  order,
  onBeginDrag,
  onDock,
  onContentEdited,
  onToggle,
  desktopPinned = false,
  onToggleDesktopPinned,
  sizeControl,
  minHeight,
}: {
  todo: TodoItemModel;
  width?: number;
  order?: number;
  onBeginDrag: () => void;
  onDock: () => void;
  onContentEdited?: () => void;
  onToggle: (id: string, nextDone: boolean) => void;
  desktopPinned?: boolean;
  sizeControl?: FloatingCardSizeControl;
  onToggleDesktopPinned?: () => void;
  minHeight?: number;
}) {
  const { t } = useI18n();
  const groups = useTodosStore((state) => state.groups);
  const [isGroupDialogOpen, setIsGroupDialogOpen] = useState(false);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const cardRef = useRef<HTMLElement | null>(null);
  const pendingPointerRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const groupAccentColor = resolveTodoAccentColor(todo, groups);
  const hasAssignedGroup = Boolean(resolveTodoGroup(todo, groups));

  const clearPendingPointer = (element: HTMLElement, pointerId: number) => {
    pendingPointerRef.current = null;
    if (typeof element.hasPointerCapture === "function" && element.hasPointerCapture(pointerId)) {
      element.releasePointerCapture(pointerId);
    }
  };

  return (
    <>
      <motion.article
        ref={cardRef}
        data-no-window-drag="true"
        data-testid="todo-item"
        data-todo-item-id={todo.id}
        data-card-grouped={hasAssignedGroup}
        data-todo-status={todo.done ? "done" : "active"}
        aria-label={t.todos.reorder}
        className="content-card-classic todo-card paper-card cq-card relative overflow-hidden rounded-[18px] px-2 py-1.25 cursor-grab active:cursor-grabbing"
        style={{
          ...getTodoGroupStyle(groupAccentColor, hasAssignedGroup),
          background: getTodoCardSurface(todo, groupAccentColor, hasAssignedGroup),
          borderColor: hasAssignedGroup ? colorWithAlpha(groupAccentColor, "40") : undefined,
          width: width ? `${width}px` : "100%",
          minHeight,
        }}
        onPointerDownCapture={(event) => {
          if (event.button !== 0) {
            return;
          }

          if (isFloatingTodoInteractiveTarget(event.target)) {
            pendingPointerRef.current = null;
            return;
          }

          pendingPointerRef.current = {
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY,
          };
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onPointerMoveCapture={(event) => {
          const pendingPointer = pendingPointerRef.current;
          if (!pendingPointer || pendingPointer.pointerId !== event.pointerId) {
            return;
          }

          const distance = Math.hypot(event.clientX - pendingPointer.x, event.clientY - pendingPointer.y);
          if (distance < FLOATING_TODO_DRAG_THRESHOLD_PX) {
            return;
          }

          clearPendingPointer(event.currentTarget, event.pointerId);
          // Defer to next microtask so the WebView finishes processing the
          // pointer event before the native drag loop starts.
          Promise.resolve().then(() => onBeginDrag());
        }}
        onPointerUpCapture={(event) => {
          if (isFloatingTodoInteractiveTarget(event.target)) {
            pendingPointerRef.current = null;
            return;
          }

          const pendingPointer = pendingPointerRef.current;
          if (!pendingPointer || pendingPointer.pointerId !== event.pointerId) {
            return;
          }

          clearPendingPointer(event.currentTarget, event.pointerId);
          setIsEditDialogOpen(true);
        }}
        onPointerCancelCapture={(event) => {
          const pendingPointer = pendingPointerRef.current;
          if (!pendingPointer || pendingPointer.pointerId !== event.pointerId) {
            return;
          }

          clearPendingPointer(event.currentTarget, event.pointerId);
        }}
      >
        <TodoRowBody
          todo={todo}
          hasAssignedGroup={hasAssignedGroup}
          order={order}
          onDelete={onDock}
          onOpenGroupDialog={() => setIsGroupDialogOpen(true)}
          onToggle={(nextDone) => onToggle(todo.id, nextDone)}
          actionVariant="dock"
          desktopPinned={desktopPinned}
          onToggleDesktopPinned={onToggleDesktopPinned}
          sizeControl={sizeControl}
        />
      </motion.article>
      <FloatingTodoEditDialog todo={todo} isOpen={isEditDialogOpen} onClose={() => setIsEditDialogOpen(false)} onContentEdited={onContentEdited} />
      <TodoGroupDialog todoId={todo.id} isOpen={isGroupDialogOpen} onClose={() => setIsGroupDialogOpen(false)} />
    </>
  );
}

function FloatingTodoEditDialog({
  todo,
  isOpen,
  onClose,
  onContentEdited,
}: {
  todo: TodoItemModel;
  isOpen: boolean;
  onClose: () => void;
  onContentEdited?: () => void;
}) {
  const { t } = useI18n();
  const updateTodoText = useTodosStore((state) => state.updateTodoText);
  const moveTodosToDate = useTodosStore((state) => state.moveTodosToDate);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const [draft, setDraft] = useState(todo.text);
  const [dateDraft, setDateDraft] = useState(todo.dateKey);
  useEffect(() => {
    if (isOpen && inputRef.current) syncTextareaHeight(inputRef.current);
  }, [draft, isOpen]);

  const normalizedDraft = draft.trim();
  const isSaveDisabled =
    normalizedDraft.length === 0 || (normalizedDraft === todo.text.trim() && dateDraft === todo.dateKey);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    setDraft(todo.text);
    setDateDraft(todo.dateKey);
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }, [isOpen, todo.dateKey, todo.text]);

  const handleSave = () => {
    if (isSaveDisabled) {
      return;
    }

    if (normalizedDraft !== todo.text.trim()) {
      updateTodoText(todo.id, normalizedDraft);
      onContentEdited?.();
    }

    if (/^\d{4}-\d{2}-\d{2}$/.test(dateDraft) && dateDraft !== todo.dateKey) {
      moveTodosToDate([todo.id], dateDraft);
    }

    onClose();
  };

  return createPortal(
    <AnimatePresence>
      {isOpen ? (
        <motion.div
          data-no-window-drag="true"
          className="floatem-modal-backdrop fixed inset-0 z-[90] flex items-center justify-center bg-[rgba(30,25,21,0.24)] px-5 py-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={t.todos.editDialogTitle}
            className="floatem-dialog paper-panel flex w-full max-w-[420px] flex-col rounded-[24px] p-5 shadow-[0_26px_48px_rgba(30,25,21,0.24)]"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: 8 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <span className="status-chip" data-tone={todo.done ? "jade" : "coral"}>
                  <SquarePenIcon size={11} />
                  {todo.done ? t.todos.statusDone : t.todos.statusUndone}
                </span>
                <p className="mt-2 font-display text-[22px] font-semibold tracking-[-0.05em] text-[var(--brown-strong)]">
                  {t.todos.editDialogTitle}
                </p>
                <p className="mt-1 text-[12px] leading-6 text-[var(--muted)]">{t.todos.editDialogSubtitle}</p>
              </div>
              <motion.button
                type="button"
                aria-label={t.common.close}
                data-tooltip={t.common.close}
                data-no-window-drag="true"
                className="paper-icon-button inline-flex h-9 w-9 min-h-0 min-w-0 rounded-[12px]"
                whileHover={{ y: -1.5, scale: 1.03 }}
                whileTap={{ scale: 0.97 }}
                onClick={onClose}
              >
                <XIcon size={14} />
              </motion.button>
            </div>

            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                handleSave();
              }}
            >
              <label className="flex flex-col gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--muted)]">
                  {t.todos.titleLabel}
                </span>
                <textarea
                  ref={inputRef}
                  rows={1}
                  aria-label={t.todos.titleLabel}
                  value={draft}
                  onChange={(event) => setDraft(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                  placeholder={t.todos.titlePlaceholder}
                  className="todo-edit-textarea textarea-reset max-h-[180px] todo-input-field min-w-0 px-3 py-2.5 type-todo-title text-[var(--dark-text)] outline-none placeholder:text-[var(--muted)]"
                />
              </label>

              <label className="flex flex-col gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--muted)]">
                  {t.todos.date}
                </span>
                <span className="surface-field inline-flex w-full items-center gap-2 rounded-[16px] border px-3 py-2.5 text-[12.5px] font-medium text-[var(--dark-text)]">
                  <CalendarDaysIcon size={15} />
                  <input
                    type="date"
                    aria-label={t.todos.date}
                    value={dateDraft}
                    onChange={(event) => setDateDraft(event.currentTarget.value)}
                    className="min-w-0 flex-1 bg-transparent font-medium outline-none"
                  />
                </span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-1">
                <motion.button
                  type="button"
                  data-no-window-drag="true"
                  data-tooltip={t.common.cancel}
                  className="paper-button inline-flex items-center justify-center rounded-[14px] px-3.5 py-2.5 text-[12px] font-semibold text-[var(--dark-text)]"
                  whileHover={{ y: -1.5, scale: 1.01 }}
                  whileTap={{ scale: 0.985 }}
                  onClick={onClose}
                >
                  {t.common.cancel}
                </motion.button>
                <motion.button
                  type="submit"
                  data-no-window-drag="true"
                  data-tooltip={t.common.save}
                  disabled={isSaveDisabled}
                  className={`paper-button paper-button-primary inline-flex items-center justify-center rounded-[14px] px-3.5 py-2.5 text-[12px] font-semibold ${
                    isSaveDisabled ? "cursor-not-allowed opacity-60" : ""
                  }`}
                  whileHover={isSaveDisabled ? undefined : { y: -1.5, scale: 1.01 }}
                  whileTap={isSaveDisabled ? undefined : { scale: 0.985 }}
                >
                  {t.common.save}
                </motion.button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

export function TodoItem({
  todo,
  order,
  onDelete,
  onEdit,
  onSelect,
  onToggle,
  dropPreview = false,
  dockInsertionEdge = null,
  isSelected = false,
  selectionMode = false,
  isFloatingOut = false,
}: TodoItemProps) {
  const reduceMotion = useReducedMotion();
  const { t } = useI18n();
  const hasFloated = useTodosStore((state) => state.floatingTodoIds.includes(todo.id));
  const groups = useTodosStore((state) => state.groups);
  const [isGroupDialogOpen, setIsGroupDialogOpen] = useState(false);
  const cardRef = useRef<HTMLElement | null>(null);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: todo.id,
    disabled: selectionMode,
  });
  const groupAccentColor = resolveTodoAccentColor(todo, groups);
  const hasAssignedGroup = Boolean(resolveTodoGroup(todo, groups));
  const setArticleRef = (node: HTMLElement | null) => {
    cardRef.current = node;
    setNodeRef(node);
  };

  return (
    <>
      <motion.article
        ref={setArticleRef}
        layout={false}
        initial={reduceMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        exit="exit"
        variants={{
          exit: (completedIds: readonly string[] = []) => ({
            opacity: 0,
            transition: { duration: reduceMotion || completedIds.includes(todo.id) ? 0 : 0.1 },
          }),
        }}
        transition={{ type: "tween", duration: reduceMotion ? 0 : 0.1, ease: "linear" }}
        style={{
          ...getTodoGroupStyle(groupAccentColor, hasAssignedGroup),
          background: isDragging ? "transparent" : getTodoCardSurface(todo, groupAccentColor, hasAssignedGroup),
          borderColor: isDragging ? "transparent" : hasAssignedGroup ? colorWithAlpha(groupAccentColor, "40") : undefined,
          outline: isDragging ? "none" : undefined,
          // Keep the sortable slot in the list, but never leave the source
          // card's surface behind the DragOverlay while it is being moved.
          visibility: isDragging || isFloatingOut || hasFloated ? "hidden" : undefined,
          transform: CSS.Transform.toString(transform),
          transition,
        }}
        {...attributes}
        {...(selectionMode ? {} : listeners)}
        data-no-window-drag="true"
        data-testid="todo-item"
        data-todo-item-id={todo.id}
        data-dock-entity-id={todo.id}
        data-card-grouped={hasAssignedGroup}
        data-todo-status={todo.done ? "done" : "active"}
        data-dragging={isDragging}
        aria-label={t.todos.reorder}
        className={`content-card-classic todo-card paper-card cq-card mx-1 relative overflow-hidden rounded-[18px] px-2 py-1.25 cursor-grab active:cursor-grabbing ${
          isDragging ? "border-transparent bg-transparent shadow-none" : ""
        } ${selectionMode ? "cursor-pointer active:cursor-pointer" : ""}`}
        onClick={() => {
          if (selectionMode && !todo.done) {
            onSelect?.(todo.id);
            return;
          }

          onEdit?.(todo);
        }}
      >
        <TodoRowBody
          todo={todo}
          hasAssignedGroup={hasAssignedGroup}
          order={order}
          onDelete={(target) => onDelete(todo.id, cardRef.current?.getBoundingClientRect() ?? target)}
          onOpenGroupDialog={() => setIsGroupDialogOpen(true)}
          onSelect={() => onSelect?.(todo.id)}
          onToggle={(nextDone) => onToggle(todo.id, nextDone)}
          isDraggingPlaceholder={isDragging}
          isDropTargetPreview={dropPreview}
          isSelected={isSelected}
          selectionMode={selectionMode}
        />
        {dockInsertionEdge ? (
          <div
            aria-hidden="true"
            data-testid="todo-dock-insertion-line"
            data-edge={dockInsertionEdge}
            className={`pointer-events-none absolute left-3 right-3 z-30 h-[3px] rounded-full bg-[rgb(31,168,122)] shadow-[0_0_0_3px_rgba(31,168,122,0.16)] ${
              dockInsertionEdge === "before" ? "top-[1px]" : "bottom-[1px]"
            }`}
          />
        ) : null}
      </motion.article>
      <TodoGroupDialog todoId={todo.id} isOpen={isGroupDialogOpen} onClose={() => setIsGroupDialogOpen(false)} />
    </>
  );
}

export function CompletedTodoItem({
  todo,
  onDelete,
  onEdit,
  onSelect,
  onToggle,
  isSelected = false,
  selectionMode = false,
}: TodoItemProps) {
  const reduceMotion = useReducedMotion();
  const groups = useTodosStore((state) => state.groups);
  const groupAccentColor = resolveTodoAccentColor(todo, groups);
  const hasAssignedGroup = Boolean(resolveTodoGroup(todo, groups));
  const [isGroupDialogOpen, setIsGroupDialogOpen] = useState(false);
  const cardRef = useRef<HTMLElement | null>(null);

  return (
    <>
      <motion.article
        ref={cardRef}
        layout={false}
        initial={reduceMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: reduceMotion ? 0 : 0.1 } }}
        transition={{ type: "tween", duration: reduceMotion ? 0 : 0.1, ease: "linear" }}
        data-no-window-drag="true"
        data-testid="todo-item"
        data-todo-item-id={todo.id}
        data-card-grouped={hasAssignedGroup}
        data-todo-status={todo.done ? "done" : "active"}
        style={{
          ...getTodoGroupStyle(groupAccentColor, hasAssignedGroup),
          background: getTodoCardSurface(todo, groupAccentColor, hasAssignedGroup),
          borderColor: hasAssignedGroup ? colorWithAlpha(groupAccentColor, "40") : undefined,
        }}
        className="content-card-classic todo-card paper-card cq-card mx-1 relative overflow-hidden rounded-[18px] px-2 py-1.25"
        onClick={() => {
          if (selectionMode && !todo.done) {
            onSelect?.(todo.id);
            return;
          }

          onEdit?.(todo);
        }}
      >
        <TodoRowBody
          todo={todo}
          hasAssignedGroup={hasAssignedGroup}
          onDelete={(target) => onDelete(todo.id, cardRef.current?.getBoundingClientRect() ?? target)}
          onOpenGroupDialog={() => setIsGroupDialogOpen(true)}
          onSelect={() => onSelect?.(todo.id)}
          onToggle={(nextDone) => onToggle(todo.id, nextDone)}
          isSelected={isSelected}
          selectionMode={selectionMode}
        />
      </motion.article>
      <TodoGroupDialog todoId={todo.id} isOpen={isGroupDialogOpen} onClose={() => setIsGroupDialogOpen(false)} />
    </>
  );
}
