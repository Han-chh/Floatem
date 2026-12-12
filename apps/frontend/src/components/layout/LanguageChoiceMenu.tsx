import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckIcon, ChevronDownIcon } from "../icons/AppIcons";

type Choice = { value: string; label: string };

export function LanguageChoiceMenu({ id, label, describedBy, value, options, disabled, onChange }: {
  id: string;
  label: string;
  describedBy: string;
  value: string;
  options: readonly Choice[];
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const listId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [placement, setPlacement] = useState<{ host: HTMLElement; left: number; top: number; width: number; maxHeight: number } | null>(null);
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const labels = options.map((option) => option.label).join("|");

  useLayoutEffect(() => {
    if (!open || disabled) return;
    const reposition = () => {
      const trigger = triggerRef.current;
      const host = trigger?.closest<HTMLElement>(".floatem-dialog");
      if (!trigger || !host) return;
      const rect = trigger.getBoundingClientRect();
      const bounds = host.getBoundingClientRect();
      const above = rect.top - Math.max(12, bounds.top + 8) - 4;
      const below = Math.min(innerHeight - 12, bounds.bottom - 8) - rect.bottom - 4;
      const desiredHeight = options.length * 34 + 10;
      const openAbove = below < desiredHeight && above > below;
      const maxHeight = Math.max(34, Math.min(desiredHeight, openAbove ? above : below));
      setPlacement({
        host,
        left: rect.left - bounds.left - host.clientLeft + host.scrollLeft,
        top: (openAbove ? rect.top - maxHeight - 4 : rect.bottom + 4) - bounds.top - host.clientTop + host.scrollTop,
        width: rect.width,
        maxHeight,
      });
    };
    const outside = (event: PointerEvent) => {
      if (!triggerRef.current?.contains(event.target as Node) && !popupRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    reposition();
    window.addEventListener("resize", reposition);
    document.addEventListener("scroll", reposition, true);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("resize", reposition);
      document.removeEventListener("scroll", reposition, true);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open, disabled, options.length, labels]);

  const choose = (index: number) => {
    onChange(options[index].value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-label={label}
        aria-describedby={describedBy}
        aria-expanded={open && !disabled}
        aria-haspopup="listbox"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${activeIndex}` : undefined}
        disabled={disabled}
        className="floatem-select-trigger mt-2"
        onClick={() => { setActiveIndex(selectedIndex); setOpen((current) => !current); }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setActiveIndex(open ? (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length : selectedIndex);
            setOpen(true);
          } else if (open && (event.key === "Home" || event.key === "End")) {
            event.preventDefault();
            setActiveIndex(event.key === "Home" ? 0 : options.length - 1);
          } else if (open && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            choose(activeIndex);
          } else if (event.key === "Tab") {
            setOpen(false);
          }
        }}
      >
        <span className="min-w-0 truncate">{options[selectedIndex].label}</span>
        <ChevronDownIcon size={14} className={open ? "rotate-180" : ""} />
      </button>
      {open && !disabled && placement ? createPortal(
        <div
          ref={popupRef}
          id={listId}
          role="listbox"
          aria-label={label}
          className="floatem-popover floatem-select-menu paper-scroll"
          style={{ left: placement.left, top: placement.top, width: placement.width, maxHeight: placement.maxHeight }}
        >
          {options.map((option, index) => (
            <div
              key={option.value}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={option.value === value}
              data-active={index === activeIndex}
              className="floatem-select-option"
              onPointerMove={() => setActiveIndex(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(index)}
            >
              <span className="min-w-0 truncate">{option.label}</span>
              {option.value === value ? <CheckIcon size={14} /> : null}
            </div>
          ))}
        </div>,
        placement.host,
      ) : null}
    </>
  );
}
