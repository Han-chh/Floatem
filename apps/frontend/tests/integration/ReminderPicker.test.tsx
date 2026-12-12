import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReminderPicker } from "../../src/components/todos/ReminderPicker";

function openDialog() {
  fireEvent.click(screen.getByRole("button", { name: "Set reminder" }));
}

function selectListboxOption(listboxName: string, label: string) {
  fireEvent.click(screen.getByRole("button", { name: listboxName }));
  const listbox = screen.getByRole("listbox", { name: listboxName });
  const options = within(listbox).getAllByRole("option", { name: label });
  const target = options.find((option) => option.getAttribute("aria-disabled") !== "true") ?? options[0];

  fireEvent.click(target!);
}

function selectHour(label: string) {
  selectListboxOption("Hour", label);
}

function selectMinute(label: string) {
  selectListboxOption("Minute", label);
}

describe("ReminderPicker", () => {
  afterEach(() => {
    delete window.floatemHost;
    delete window.floatemNative;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("rejects reminder times earlier than now after the dialog clock advances", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-05T11:59:00"));
    const onChange = vi.fn();

    render(<ReminderPicker todoTitle="Ship alpha" reminderAt={null} onChange={onChange} />);

    openDialog();
    selectHour("12");
    selectMinute("00");

    vi.setSystemTime(new Date("2026-04-05T12:01:00"));
    vi.advanceTimersByTime(31_000);

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText("Reminder time must be later than the current time.")).toBeInTheDocument();
  });

  it("saves a future reminder from the dialog", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-05T12:00:00"));
    const onChange = vi.fn();

    render(<ReminderPicker todoTitle="Ship beta" todoDateKey="2026-04-06" reminderAt={null} onChange={onChange} />);

    openDialog();

    selectHour("09");
    selectMinute("30");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(onChange).toHaveBeenCalledWith(new Date("2026-04-06T09:30:00").getTime());
  });

  it("interprets selected reminder time in the configured timezone", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-05T12:00:00Z"));
    const onChange = vi.fn();

    render(
      <ReminderPicker
        todoTitle="Ship timezone"
        todoDateKey="2026-04-06"
        reminderAt={null}
        onChange={onChange}
        timeZone="America/New_York"
      />,
    );

    openDialog();
    selectHour("09");
    selectMinute("30");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(onChange).toHaveBeenCalledWith(Date.UTC(2026, 3, 6, 13, 30));
  });

  it("uses 12-hour labels when configured", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-05T12:00:00"));

    render(<ReminderPicker todoTitle="Ship clock" reminderAt={null} onChange={vi.fn()} timeFormat="12h" />);

    openDialog();

    fireEvent.click(screen.getByRole("button", { name: "Hour" }));
    expect(screen.getByRole("option", { name: "9 AM" })).toBeInTheDocument();
    expect(screen.getByText(/12:15 PM/)).toBeInTheDocument();
  });

  it("uses quick shortcuts to fill valid reminder times on the todo date", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-05T12:00:00"));
    const onChange = vi.fn();

    render(<ReminderPicker todoTitle="Ship gamma" reminderAt={null} onChange={onChange} />);

    openDialog();

    fireEvent.click(screen.getByRole("button", { name: "In 30m" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(onChange).toHaveBeenCalledWith(new Date("2026-04-05T12:30:00").getTime());
  });

  it("marks the first available quick shortcut as the guide recommendation", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-05T14:00:00"));

    render(<ReminderPicker todoTitle="Guide reminder" reminderAt={null} onChange={vi.fn()} />);

    openDialog();

    expect(screen.getByRole("button", { name: "Afternoon" })).toHaveAttribute(
      "data-guide-reminder",
      "recommended",
    );
    expect(screen.getByRole("button", { name: "Morning" })).not.toHaveAttribute("data-guide-reminder");
  });

  it("highlights the quick shortcut that matches the custom time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-05T12:00:00"));

    render(<ReminderPicker todoTitle="Ship highlight" reminderAt={null} onChange={vi.fn()} />);

    openDialog();

    const thirtyMinuteShortcut = screen.getByRole("button", { name: "In 30m" });
    const oneHourShortcut = screen.getByRole("button", { name: "In 1h" });

    expect(thirtyMinuteShortcut).toHaveAttribute("aria-pressed", "false");
    expect(oneHourShortcut).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(thirtyMinuteShortcut);

    expect(thirtyMinuteShortcut).toHaveAttribute("aria-pressed", "true");
    expect(oneHourShortcut).toHaveAttribute("aria-pressed", "false");

    selectHour("13");
    selectMinute("00");

    expect(thirtyMinuteShortcut).toHaveAttribute("aria-pressed", "false");
    expect(oneHourShortcut).toHaveAttribute("aria-pressed", "true");

    selectMinute("15");

    expect(thirtyMinuteShortcut).toHaveAttribute("aria-pressed", "false");
    expect(oneHourShortcut).toHaveAttribute("aria-pressed", "false");
  });

  it("disables past hour options in the dropdown", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-05T12:00:00"));

    render(<ReminderPicker todoTitle="Ship past hour" reminderAt={null} onChange={vi.fn()} />);

    openDialog();
    selectMinute("30");
    fireEvent.click(screen.getByRole("button", { name: "Hour" }));

    const hourListbox = screen.getByRole("listbox", { name: "Hour" });

    expect(within(hourListbox).getByRole("option", { name: "11" })).toHaveAttribute("aria-disabled", "true");
    expect(within(hourListbox).getByRole("option", { name: "13" })).toHaveAttribute("aria-disabled", "false");
  });

  it("keeps the current hour available and disables only elapsed minutes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-05T12:35:00"));

    render(<ReminderPicker todoTitle="Ship this hour" reminderAt={null} onChange={vi.fn()} />);

    openDialog();
    fireEvent.click(screen.getByRole("button", { name: "Hour" }));
    const hourListbox = screen.getByRole("listbox", { name: "Hour" });
    expect(within(hourListbox).getByRole("option", { name: "12" })).toHaveAttribute("aria-disabled", "false");

    fireEvent.click(within(hourListbox).getByRole("option", { name: "12" }));
    fireEvent.click(screen.getByRole("button", { name: "Minute" }));
    const minuteListbox = screen.getByRole("listbox", { name: "Minute" });
    expect(within(minuteListbox).getByRole("option", { name: "34" })).toHaveAttribute("aria-disabled", "true");
    expect(within(minuteListbox).getByRole("option", { name: "36" })).toHaveAttribute("aria-disabled", "false");
  });

  it("marks relative shortcuts as not same day for a different todo date", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-05T12:00:00"));

    render(
      <ReminderPicker todoTitle="Ship tomorrow" todoDateKey="2026-04-06" reminderAt={null} onChange={vi.fn()} />,
    );

    openDialog();
    const thirtyMinutes = screen.getByRole("button", { name: "In 30m" });
    const oneHour = screen.getByRole("button", { name: "In 1h" });
    expect(thirtyMinutes).toHaveAttribute("aria-disabled", "true");
    expect(oneHour).toHaveAttribute("aria-disabled", "true");
    expect(thirtyMinutes).toHaveAttribute("data-tooltip", "Not same day");
    expect(oneHour).toHaveAttribute("data-tooltip", "Not same day");
    expect(screen.getByRole("button", { name: "Early morning" })).toHaveAttribute("data-tooltip", "07:00");
    expect(screen.getByRole("button", { name: "Morning" })).toHaveAttribute("data-tooltip", "10:00");
  });

  it("marks every shortcut as passed for a past todo date", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-05T12:00:00"));

    render(<ReminderPicker todoTitle="Missed yesterday" todoDateKey="2026-04-04" reminderAt={null} onChange={vi.fn()} />);
    openDialog();

    ["In 30m", "In 1h", "Early morning", "Morning", "Afternoon", "Evening"].forEach((label) => {
      const shortcut = screen.getByRole("button", { name: label });
      expect(shortcut).toHaveAttribute("aria-disabled", "true");
      expect(shortcut).toHaveAttribute("data-tooltip", "Already passed");
    });
  });

  it("saves the reminder before requesting permission and offers to open notification settings", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-05T12:00:00"));
    const saveReminder = vi.fn();
    const checkNotificationPermission = vi.fn(async () => ({ allowed: false }));
    const openNotificationSettings = vi.fn(async () => {});
    openNotificationSettings.mockRejectedValueOnce(new Error("System Settings unavailable"));
    window.floatemHost = {
      platform: "macos",
      checkNotificationPermission,
      openNotificationSettings,
    } as unknown as NonNullable<typeof window.floatemHost>;

    render(<ReminderPicker todoTitle="Permission check" reminderAt={null} onChange={saveReminder} />);
    openDialog();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await act(async () => {
      await Promise.resolve();
    });
    const warning = screen.getByRole("alertdialog", { name: "Notifications are turned off" });
    expect(within(warning).getByText(/System Settings → Notifications → Floatem/)).toBeInTheDocument();
    expect(checkNotificationPermission).toHaveBeenCalledWith({ language: "en" });
    expect(saveReminder.mock.invocationCallOrder[0]).toBeLessThan(checkNotificationPermission.mock.invocationCallOrder[0]);

    await act(async () => fireEvent.click(within(warning).getByRole("button", { name: "Open settings" })));
    expect(within(warning).getByRole("alert")).toHaveTextContent("Floatem couldn't open System Settings");
    await act(async () => fireEvent.click(within(warning).getByRole("button", { name: "Open settings" })));
    expect(openNotificationSettings).toHaveBeenCalledTimes(2);
  });

  it("does not expose calendar controls in the reminder dialog", () => {
    render(<ReminderPicker todoTitle="Ship calendar-free" reminderAt={null} onChange={vi.fn()} />);

    openDialog();

    expect(screen.queryByLabelText("Month")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Year")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tomorrow" })).not.toBeInTheDocument();
  });

  it("shows close button, time controls, and quick shortcut buttons", async () => {
    render(<ReminderPicker todoTitle="Ship delta" reminderAt={null} onChange={vi.fn()} />);

    openDialog();

    const closeButtons = screen.getAllByRole("button", { name: "Close" });
    expect(closeButtons.length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Hour" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Minute" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "In 30m" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "In 1h" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "In 2h" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Early morning" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Morning" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Afternoon" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Evening" })).toBeInTheDocument();

    fireEvent.click(closeButtons[0]!);

    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: "Set todo reminder" })).not.toBeVisible();
    });
  });
});
