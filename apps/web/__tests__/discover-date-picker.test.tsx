import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRouter } from "next/navigation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { useFilters } from "@/hooks/useFilters";
import { DiscoverFilterDate } from "@/components/discover/discover";

const replace = vi.fn();
beforeEach(() => {
  replace.mockClear();
  vi.mocked(useRouter).mockReturnValue({
    bfcacheId: "discover-date-test",
    push: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    replace,
    prefetch: vi.fn(),
  });
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

async function pickDate(year: string, month: string, day: string) {
  const calendar = (await screen.findByRole("grid")).closest('[role="dialog"]');
  if (!(calendar instanceof HTMLElement))
    throw new Error("Calendar is missing");
  const dropdowns = within(calendar).getAllByRole("combobox");
  fireEvent.keyDown(dropdowns[1], { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: year }));
  fireEvent.keyDown(dropdowns[0], { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: month }));
  fireEvent.click(within(calendar).getByRole("gridcell", { name: day }));
}

const closeCalendar = async () => {
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
  await waitFor(() =>
    expect(screen.queryByRole("grid")).not.toBeInTheDocument(),
  );
};

describe("Discover date ranges", () => {
  it.each([
    ["movie", "/movies", "Release date", "primary_release_date"],
    ["tv", "/tvshows", "First air date", "first_air_date"],
  ] as const)(
    "selects and saves both dates for %s",
    async (type, path, label, key) => {
      window.history.replaceState({}, "", `${path}?view=discover&mode=results`);
      function Range() {
        const { getFilter, setFilter, saveFilters } = useFilters(type);
        const [revision, setRevision] = useState(0);
        return (
          <div data-revision={revision}>
            <p>{label}</p>
            <DiscoverFilterDate
              label="From"
              align="start"
              value={getFilter(`${key}.gte`)}
              disableAfter={getFilter(`${key}.lte`)}
              onChange={(value) => setFilter({ [`${key}.gte`]: value })}
            />
            <DiscoverFilterDate
              label="To"
              align="end"
              value={getFilter(`${key}.lte`)}
              disableBefore={getFilter(`${key}.gte`)}
              onChange={(value) => setFilter({ [`${key}.lte`]: value })}
            />
            <button type="button" onClick={() => setRevision(revision + 1)}>
              Rerender
            </button>
            <button type="button" onClick={() => saveFilters()}>
              Save Changes
            </button>
          </div>
        );
      }
      render(<Range />);
      const user = userEvent.setup();
      expect(screen.getByText(label)).toBeInTheDocument();
      await user.click(
        screen.getAllByRole("button", { name: "Select date..." })[0],
      );
      await pickDate("2015", "March", "10");
      expect(
        screen.getByRole("button", { name: "Mar 10, 2015" }),
      ).toBeInTheDocument();
      // Navigation after selection must stay independent of the selected month.
      await pickDate("2015", "April", "11");
      expect(
        screen.getByRole("button", { name: "Apr 11, 2015" }),
      ).toBeInTheDocument();
      await closeCalendar();
      await user.click(screen.getByRole("button", { name: "Select date..." }));
      await pickDate("2016", "May", "20");
      expect(
        screen.getByRole("button", { name: "May 20, 2016" }),
      ).toBeInTheDocument();
      expect(replace).not.toHaveBeenCalled();
      await closeCalendar();
      await user.click(screen.getByRole("button", { name: "Rerender" }));
      await user.click(screen.getByRole("button", { name: "Save Changes" }));
      const url = new URL(replace.mock.calls[0][0], "http://localhost");
      expect(url.pathname).toBe(path);
      expect(url.searchParams.get(`${key}.gte`)).toBe("2015-04-11");
      expect(url.searchParams.get(`${key}.lte`)).toBe("2016-05-20");
      expect(url.searchParams.get("view")).toBe("discover");
      expect(url.searchParams.get("mode")).toBe("results");
    },
  );
});
