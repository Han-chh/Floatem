import { expect, test, type Page } from "@playwright/test";
import type { DragPreviewPayload } from "@floatem/native-bridge";
import { createNoteCard, createTodoItem, DEFAULT_SETTINGS } from "../../src/lib/models";

async function openFloatingCard(page: Page, payload: DragPreviewPayload) {
  await page.addInitScript(({ payload, settings }) => {
    window.__FLOATEM_FLOATING_CARD_STATE__ = payload;
    Object.assign(window, {
      floatemHost: {
        platform: "macos",
        loadAllData: async () => ({
          notes: { cards: payload.kind === "note" ? [payload.note] : [], groups: [] },
          todos: { items: payload.kind === "todo" ? [payload.todo] : [], groups: [] },
          settings,
        }),
        saveNotes: async () => {},
        saveTodos: async () => {},
        reportFrontendReady: async () => {},
        setEditableInputActive: async () => {},
        setTextCompositionActive: async () => {},
        resizeFloatingCard: async ({ width, height, compact }: { width: number; height: number; compact?: boolean }) => {
          document.documentElement.dataset.requestedCardSize = `${width}x${height}${compact ? "-compact" : ""}`;
        },
        startFloatingCardDrag: async () => {
          const root = document.documentElement;
          root.dataset.cardDragCount = String(Number(root.dataset.cardDragCount ?? 0) + 1);
        },
        completeFloatingCardGuide: async (phase: string) => {
          document.documentElement.dataset.completedGuide = phase;
        },
      },
    });
  }, { payload, settings: DEFAULT_SETTINGS });
  await page.goto("/floating.html");
}

test("preserves unselected rich text and restores a button-sized floating note", async ({ page }) => {
  const note = createNoteCard({
    title: "Floating note",
    content: [
      { type: "paragraph", children: [
        { text: "Select this text ", color: "#a24633" },
        { text: "Keep this color", color: "#3158bd" },
      ] },
    ],
  });
  await openFloatingCard(page, {
    kind: "note", language: "en", size: { width: 420, height: 218 },
    pointerOffset: { x: 210, y: 150 }, note: { ...note, previewText: "" }, groups: [],
  });
  const editor = page.locator('[data-action="note-rich-editor"]');
  const verifySelection = async () => {
    const untouched = editor.getByText("Keep this color");
    await expect(untouched).toHaveCSS("color", "rgb(49, 88, 189)");
    await expect(untouched).toHaveCSS("cursor", "text");

    await editor.focus();
    const before = await untouched.screenshot({ animations: "disabled" });
    await editor.evaluate((element) => {
      const text = element.querySelector('[data-slate-string]')!.firstChild!;
      window.getSelection()!.setBaseAndExtent(text, 0, text, 6);
    });
    await expect.poll(() => page.evaluate(() => String(window.getSelection()))).toBe("Select");
    expect((await untouched.screenshot({ animations: "disabled" })).equals(before)).toBe(true);
  };
  await verifySelection();

  const shell = page.getByTestId("floating-card-shell");
  const frame = shell.locator("..");
  const regularSize = await frame.boundingBox();
  await page.getByRole("button", { name: "Make floating card smaller" }).click();
  const restore = page.getByRole("button", { name: "Restore floating card size" });
  await expect(page.locator("html")).toHaveAttribute("data-requested-card-size", "30x30-compact");
  await expect(restore).toHaveCSS("border-top-left-radius", "11px");
  const chip = (await restore.boundingBox())!;
  expect(chip).toMatchObject({ width: 30, height: 30 });
  await expect(restore.locator("svg rect")).toHaveAttribute("fill", "var(--theme-action-soft)");
  await expect(restore.locator("svg rect")).toHaveAttribute("width", "18");
  await expect(page.locator("html")).not.toHaveAttribute("data-card-drag-count");
  const originalColor = await restore.evaluate((button) => getComputedStyle(button).color);
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent("floatem:floating-window-theme", { detail: "forest" }));
  });
  await expect(page.locator("html")).toHaveAttribute("data-floatem-theme", "forest");
  await expect(restore).not.toHaveCSS("color", originalColor);
  await expect(restore).toHaveCSS("background-color", "rgba(247, 251, 248, 0.96)");
  await expect(editor).toBeHidden();

  for (let drag = 1; drag <= 3; drag += 1) {
    await restore.hover();
    await expect(restore).toHaveCSS("cursor", "grab");
    await page.mouse.move(chip.x + 10, chip.y + 10);
    await page.mouse.down();
    await page.mouse.move(chip.x + 19, chip.y + 16);
    await page.mouse.up();
    await expect(page.locator("html")).toHaveAttribute("data-card-drag-count", String(drag));
    await expect(restore).toBeVisible();
  }

  await restore.click();
  await expect.poll(async () => (await frame.boundingBox())!.width).toBe(regularSize!.width);
  await verifySelection();
  await expectNoteEditorScrolling(page);
});

for (const locale of ["en", "zh-CN"] as const) {
  test(`practices resizing, restoring and scrolling the floating tutorial note in ${locale}`, async ({ page }) => {
    const chinese = locale === "zh-CN";
    const note = createNoteCard({ title: "Practice note", collapsed: true, extendedEditor: true });
    await openFloatingCard(page, {
      kind: "note", language: locale, size: { width: 420, height: 300 },
      pointerOffset: { x: 210, y: 150 }, note: { ...note, previewText: "" }, groups: [],
    });
    const showStep = (phase: string, title: string, instruction: string) => page.evaluate((detail) => {
      window.dispatchEvent(new CustomEvent("floatem:floating-card-guide", { detail }));
    }, { phase, title, instruction });
    const root = page.locator("html");
    const compact = page.locator('[data-action="floating-card-compact"]');
    const compactTitle = chinese ? "一键缩小便签" : "Make the note smaller";
    const compactInstruction = chinese
      ? "点击高亮按钮，把便签收成浮动小按钮，再点小按钮恢复"
      : "Click the highlighted button to turn the note into a small floating button. Click it again to restore the note.";
    const prompt = page.locator("[data-floating-guide-prompt]");
    const instruction = prompt.locator("[data-floating-guide-instruction]");
    await expect(compact).toBeVisible();
    await showStep("resize", chinese ? "拖动右下角缩放" : "Resize from the bottom-right",
      chinese ? "拖动高亮的右下角，放大或缩小便签" : "Drag the highlighted corner to resize the note");
    const resizeRing = page.locator("[data-floating-guide-resize-ring]");
    await expect(resizeRing).toHaveCSS("pointer-events", "none");
    const handle = page.locator('[data-action="floating-card-resize"]');
    const grip = (await handle.boundingBox())!;
    const x = grip.x + grip.width - 12;
    const y = grip.y + grip.height - 12;
    await page.mouse.click(x, y);
    await expect(root).not.toHaveAttribute("data-completed-guide");
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 35, y, { steps: 5 });
    await page.mouse.up();
    await expect(root).toHaveAttribute("data-completed-guide", "resize");

    await showStep("compact", compactTitle, compactInstruction);
    await expect(prompt).toHaveAccessibleName(compactTitle);
    await expect(instruction).toHaveText(compactInstruction);
    await expect(instruction).toHaveCSS("overflow-y", "visible");
    await compact.click();
    await expect(root).toHaveAttribute("data-completed-guide", "resize");
    await page.locator("[data-compact-guide]").click();
    await expect(root).toHaveAttribute("data-completed-guide", "compact");

    const scrollInstruction = chinese ? "在正文内向下滚动，查看更多内容。" : "Scroll down inside the editor to read more.";
    await showStep("scroll", chinese ? "在正文内滚动" : "Scroll inside the note", scrollInstruction);
    await expect(instruction).toHaveText(chinese
      ? "先点击高亮按钮展开正文。"
      : "Click the highlighted button to unfold the note.");
    await page.locator('[data-action="note-collapse"]').click();
    await expect(instruction).toHaveText(scrollInstruction);
    const editor = page.locator('[data-action="note-rich-editor"]');
    await expect.poll(() => editor.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(100);
    await editor.hover();
    await page.mouse.wheel(0, 170);
    await expect(root).toHaveAttribute("data-completed-guide", "scroll");

    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent("floatem:floating-card-guide", { detail: null }));
    });
    await expect(editor).toHaveCSS("max-height", "none");
    await expect(editor).not.toContainText(/Line 18|第 18 行/);
  });
}

test("keeps long todo text scrollable and editable after restoring the floating card", async ({ page }) => {
  const todo = createTodoItem(Array.from({ length: 25 }, (_, line) => `Todo line ${line + 1}`).join("\n"));
  await openFloatingCard(page, {
    kind: "todo", language: "en", timeZone: "UTC", timeFormat: "24h", size: { width: 360, height: 120 },
    pointerOffset: { x: 180, y: 60 }, todo, groups: [],
  });
  await page.getByRole("button", { name: "Make floating card smaller" }).click();
  const restore = page.getByRole("button", { name: "Restore floating card size" });
  await expect(restore.locator("svg rect")).toHaveAttribute("fill", "var(--theme-action-soft)");
  await expect(restore.locator("svg rect")).toHaveAttribute("height", "18");
  await expect(restore.locator("svg path")).toHaveAttribute("d", /^m7\.5 9/);
  await restore.click();
  const text = page.locator(".todo-card-text");
  await expect.poll(() => text.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(100);
  await text.hover();
  await page.mouse.wheel(0, 150);
  await expect.poll(() => text.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await text.click();
  const input = page.getByRole("textbox", { name: "Title" });
  await expect(input).toHaveValue(todo.text);
  await expect.poll(() => input.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(100);
  await input.fill("Updated todo");
  await input.press("Enter");
  await expect(text).toHaveText("Updated todo");
});

async function expectNoteEditorScrolling(page: Page) {
  const editor = page.locator('[data-action="note-rich-editor"]');
  const layout = () => editor.evaluate((element) => {
    const card = element.closest(".note-card")!;
    const header = card.querySelector<HTMLElement>(".note-card-header")!;
    const toolbar = card.querySelector<HTMLElement>('[data-action="note-rich-toolbar"]')!;
    return {
      padding: card.getBoundingClientRect().bottom - element.getBoundingClientRect().bottom,
      controlsHeight: header.offsetHeight + toolbar.offsetHeight,
      height: (element as HTMLElement).offsetHeight,
      overflow: element.scrollHeight - element.clientHeight,
    };
  });
  const short = await layout();
  expect(short.overflow).toBe(0);
  await editor.fill("A sentence that wraps to the next line as the note grows. ".repeat(95));
  await expect.poll(async () => (await layout()).overflow).toBeGreaterThan(100);
  await expect.poll(async () => (await layout()).padding).toBeCloseTo(short.padding, 0);
  const long = await layout();
  expect(long.height).toBeCloseTo(long.controlsHeight * 2, 0);
  await editor.evaluate((element) => { element.scrollTop = 0; });
  await editor.hover();
  await page.mouse.wheel(0, 180);
  await expect.poll(() => editor.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
}

test("uses the same scrolling limit and bottom padding for notes in the main panel", async ({ page }) => {
  const note = createNoteCard({ title: "Main panel note" });
  await page.addInitScript((note) => {
    window.localStorage.setItem("floatem.notes", JSON.stringify({ cards: [note], groups: [] }));
  }, note);
  await page.goto("/");
  await expect(page.locator('[data-action="note-rich-editor"]')).toBeVisible();
  await expectNoteEditorScrolling(page);
});

test("shrinks a note opened with long text when Backspace deletes it, and keeps keyboard focus", async ({ page }) => {
  const note = createNoteCard({
    title: "An existing long note",
    content: Array.from({ length: 24 }, (_, index) => ({
      type: "paragraph",
      children: [{ text: `Existing line ${index + 1} with some content` }],
    })),
  });
  await openFloatingCard(page, {
    kind: "note", language: "en", size: { width: 420, height: 390 },
    pointerOffset: { x: 210, y: 195 }, note: { ...note, previewText: "" }, groups: [],
  });
  const editor = page.locator('[data-action="note-rich-editor"]');
  await expect(editor).toContainText("Existing line 24");
  const frame = page.getByTestId("floating-card-shell").locator("..");
  const longHeight = (await frame.boundingBox())!.height;

  await editor.press("Meta+a");
  await editor.press("Backspace");
  await expect(editor).not.toContainText("Existing line");
  await expect.poll(async () => (await frame.boundingBox())!.height).toBeLessThan(longHeight - 100);
  await expect(editor).toBeFocused();
  await page.keyboard.type("Still typing");
  await expect(editor).toContainText("Still typing");

  await page.evaluate(() => {
    const replay = structuredClone(window.__FLOATEM_FLOATING_CARD_STATE__);
    window.dispatchEvent(new CustomEvent("floatem:floating-card-state", { detail: replay }));
  });
  await expect(editor).toBeFocused();
  await page.keyboard.type(" here");
  await expect(editor).toContainText("Still typing here");

  const title = page.getByRole("textbox", { name: "Note title" });
  await title.fill("A long wrapping title ".repeat(30));
  const tallTitle = (await title.boundingBox())!.height;
  await title.press("Meta+a");
  await title.press("Backspace");
  await expect(title).toHaveValue("");
  await expect.poll(async () => (await title.boundingBox())!.height).toBeLessThan(tallTitle);
  await expect(title).toBeFocused();
});

test("preserves the note editor bottom inset when enlarging a floating card", async ({ page }) => {
  const note = createNoteCard({ title: "Resizable note" });
  await openFloatingCard(page, {
    kind: "note", language: "en", size: { width: 420, height: 300 },
    pointerOffset: { x: 210, y: 150 }, note: { ...note, previewText: "" }, groups: [],
  });
  const editor = page.locator('[data-action="note-rich-editor"]');
  await expect(editor).toBeVisible();

  const bottomGap = () => editor.evaluate((element) =>
    element.closest(".note-card")!.getBoundingClientRect().bottom - element.getBoundingClientRect().bottom);
  const initialGap = await bottomGap();
  const handle = page.getByRole("separator", { name: "Resize floating card" });
  const box = (await handle.boundingBox())!;
  const grip = { x: box.x + box.width - 10, y: box.y + box.height - 10 };
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(grip.x + 105, grip.y + 75, { steps: 5 });
  await page.mouse.up();

  await expect(page.getByTestId("floating-card-scaled-content")).toHaveAttribute("data-floating-card-content-scale", "1.250");
  await expect.poll(() => bottomGap().then((gap) => Math.abs(initialGap - gap))).toBeLessThan(1);
  await expect.poll(() => editor.evaluate((element) => {
    const padding = parseFloat(getComputedStyle(element.closest(".note-card-body")!).paddingBottom);
    return padding * 1.25;
  })).toBeCloseTo(12, 1);
});

test("caps scrolling but lets an extended floating editor grow after resizing and restoring", async ({ page }) => {
  const note = createNoteCard({
    title: "Long note",
    content: Array.from({ length: 60 }, () => ({
      type: "paragraph",
      children: [{ text: "A line that stays inside the scrolling note." }],
    })),
  });
  await openFloatingCard(page, {
    kind: "note", language: "en", size: { width: 420, height: 300 },
    pointerOffset: { x: 210, y: 150 }, note: { ...note, previewText: "" }, groups: [],
  });
  const editor = page.locator('[data-action="note-rich-editor"]');
  const toggle = page.getByRole("button", { name: "Extended editor" });
  await expect(editor).toBeVisible();
  const readLayout = () => editor.evaluate((element) => {
    const card = element.closest(".note-card")!;
    const header = card.querySelector<HTMLElement>(".note-card-header")!;
    const toolbar = card.querySelector<HTMLElement>('[data-action="note-rich-toolbar"]')!;
    const controls = header.offsetHeight + toolbar.offsetHeight;
    return {
      ratio: (element as HTMLElement).offsetHeight / controls,
      overflow: element.scrollHeight - element.clientHeight,
      bottomInset: card.getBoundingClientRect().bottom - element.getBoundingClientRect().bottom,
    };
  });
  const expectExtendedMode = async () => {
    await expect(editor).toHaveCSS("max-height", "none");
    await expect.poll(async () => (await readLayout()).ratio).toBeGreaterThan(8);
    expect((await readLayout()).overflow).toBe(0);
    await expect.poll(async () => (await readLayout()).bottomInset).toBeLessThan(14);
  };
  const expectScrollingMode = async () => {
    await expect.poll(async () => (await readLayout()).ratio).toBeCloseTo(2, 1);
    expect((await readLayout()).overflow).toBeGreaterThan(0);
    await expect.poll(async () => (await readLayout()).bottomInset).toBeLessThan(14);
  };
  await expectScrollingMode();

  const shell = page.getByTestId("floating-card-shell");
  const frame = shell.locator("..");
  const handle = page.getByRole("separator", { name: "Resize floating card" });
  const dragCorner = async (widthChange: number, heightChange: number) => {
    await expect.poll(() => handle.evaluate((element) => {
      const { right, bottom } = element.getBoundingClientRect();
      return document.elementFromPoint(right - 12, bottom - 12) === element;
    })).toBe(true);
    const box = (await handle.boundingBox())!;
    const grip = { x: box.x + box.width - 12, y: box.y + box.height - 12 };
    await page.mouse.move(grip.x, grip.y);
    await page.mouse.down();
    await page.mouse.move(grip.x + widthChange, grip.y + heightChange, { steps: 4 });
    await page.mouse.up();
  };
  await dragCorner(70, 310);
  await expect.poll(async () => (await frame.boundingBox())!.width).toBeCloseTo(490, 0);
  await expectScrollingMode();
  await expect.poll(async () => (await frame.boundingBox())!.height).toBeLessThan(450);

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expectExtendedMode();
  await page.getByRole("button", { name: "Make floating card smaller" }).click();
  await page.getByRole("button", { name: "Restore floating card size" }).click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expectExtendedMode();
  await toggle.click();

  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expectScrollingMode();
  await expect.poll(async () => (await frame.boundingBox())!.height).toBeLessThan(450);

  await dragCorner(-35, -45);
  await expect.poll(async () => (await frame.boundingBox())!.width).toBeCloseTo(455, 0);
  await expectScrollingMode();
});

test("keeps the extended editor selected after reloading the main window", async ({ page }) => {
  const note = createNoteCard({ title: "Note with a display preference" });
  await page.addInitScript((note) => {
    if (!localStorage.getItem("floatem.notes")) {
      localStorage.setItem("floatem.notes", JSON.stringify({ cards: [note], groups: [] }));
    }
  }, note);
  await page.goto("/");
  await page.getByRole("button", { name: "Extended editor" }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("floatem.notes")!).cards[0].extendedEditor)).toBe(true);
  await page.reload();
  await expect(page.getByRole("button", { name: "Extended editor" })).toHaveAttribute("aria-pressed", "true");
});
