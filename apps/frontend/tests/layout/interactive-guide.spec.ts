import { expect, test, type Locator } from "@playwright/test";

for (const locale of ["en", "zh-CN"] as const) {
  test(`walks through the animated note editor guide in ${locale}`, async ({ page }) => {
    const chinese = locale === "zh-CN";
    await page.setViewportSize({ width: 360, height: 500 });
    await page.addInitScript((language) => {
      localStorage.setItem("floatem.settings", JSON.stringify({
        language,
        hasSeenHelpEntryHint: true,
      }));
    }, locale);
    await page.goto("/");
    await page.locator('[data-guide="help-open"]').click();
    await page.getByRole("button", { name: chinese ? "开始交互式指引" : "Start interactive guide" }).click();
    const dialog = page.getByRole("dialog", {
      name: chinese ? "Floatem 交互式指引" : "Floatem interactive guide",
    });
    const step = async (id: string, instruction?: string) => {
      await expect(dialog).toHaveAttribute("data-guide-step", id, { timeout: 8_000 });
      if (instruction) await expect(dialog.getByText(instruction, { exact: true })).toBeVisible();
      await expect(dialog).toHaveCSS("pointer-events", "none");
    };

    const checkControlIsClear = async (control: Locator) => {
      await expect.poll(async () => {
        const panel = await dialog.boundingBox();
        const button = await control.boundingBox();
        if (!panel || !button) return false;
        return panel.x >= button.x + button.width || button.x >= panel.x + panel.width
          || panel.y >= button.y + button.height || button.y >= panel.y + panel.height;
      }).toBe(true);
    };

    await step("navigation-collapse");
    await page.locator('[data-guide="navigation-fold"]').click();
    await step("note-add");
    await page.locator('[data-guide="note-add"]').click();
    await step("note-title");
    const title = page.locator('[data-action="note-title"]');
    await title.click();
    await title.fill(chinese ? "练习便签" : "Practice note");
    await step("note-body");
    const editor = page.locator('[data-action="note-rich-editor"]');
    await editor.click();
    await editor.fill((chinese ? "这是一段用于测试滚动的长文本。" : "This is a line of text to practice scrolling. ").repeat(70));
    await step("note-toolbar-overview");

    const toolbarToggle = page.locator('[data-action="note-toolbar-toggle"]');
    await step("note-toolbar-collapse", chinese
      ? "点击工具栏最右侧的箭头折叠格式按钮"
      : "Click the arrow at the right end of the toolbar to hide the formatting controls");
    await toolbarToggle.click();
    await step("note-toolbar-expand");
    await toolbarToggle.click();

    const editorToggle = page.locator('[data-action="note-editor-height"]');
    await step("note-editor-extend", chinese
      ? "点击高亮的加长文本框按钮。正文会随内容增高，可滚动便签列表查看长文。"
      : "Click the highlighted Extended editor button. The editor grows with the note. Scroll the Notes list to read it.");
    await expect(editorToggle).toHaveAttribute("aria-pressed", "false");
    await checkControlIsClear(editorToggle);
    await editorToggle.click();
    await step("note-editor-scroll", chinese
      ? "再点同一个按钮。正文达到高度上限后，在框内上下滚动。"
      : "Click the same button again. Once the editor reaches its height limit, scroll inside it.");
    await expect(editorToggle).toHaveAttribute("aria-pressed", "true");
    await expect(editor).toHaveCSS("max-height", "none");
    await expect.poll(() => editor.evaluate((element) => element.clientHeight)).toBeGreaterThan(500);
    await checkControlIsClear(editorToggle);
    await editorToggle.click();
    await step("note-add-second", chinese
      ? "点击新增便签，为换序准备第二张卡片"
      : "Click Add note to prepare a second card for reordering");
    await expect(editorToggle).toHaveAttribute("aria-pressed", "false");
    await expect.poll(() => editor.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(100);
    await page.locator('[data-guide="note-add"]').click();
    await step("note-reorder", chinese
      ? "按住高亮便签的空白区域，沿着虚线卡片的轨迹拖到闪动插入线"
      : "Drag the highlighted card by a blank area along the dashed-card path to the pulsing insertion line");
    const movingPreview = page.locator("[data-guide-reorder-animation]");
    const insertionLine = page.locator("[data-guide-reorder-destination]");
    await expect(movingPreview).toHaveCSS("pointer-events", "none");
    await expect(insertionLine).toHaveCSS("pointer-events", "none");

    const cards = page.getByTestId("note-card");
    const source = cards.filter({ has: page.locator('[data-action="note-title"]').filter({ hasNotText: chinese ? "练习便签" : "Practice note" }) });
    const other = cards.filter({ has: page.locator('[data-action="note-title"]').filter({ hasText: chinese ? "练习便签" : "Practice note" }) });
    await expect(source).toBeVisible();
    const from = (await source.boundingBox())!;
    const to = (await other.boundingBox())!;
    const start = { x: from.x + 16, y: from.y + 10 };
    const end = {
      x: to.x + 16,
      y: from.y > to.y ? to.y + 12 : Math.min(455, to.y + to.height - 12),
    };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 15 });
    await page.mouse.up();
    await step("note-group-open", chinese ? "点击高亮的分组标签" : "Click the highlighted group label");
    await other.locator('[data-action="note-group"]').click();
    await step("note-group-add", chinese ? "点击新增分组" : "Click Add group");
    await dialog.getByRole("button", { name: chinese ? "退出指引" : "Exit guide" }).click();
    await expect(dialog).toBeHidden();
  });
}
