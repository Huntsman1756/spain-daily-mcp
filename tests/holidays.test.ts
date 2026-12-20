import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TtlCache } from "../src/cache.js";
import { formatHolidays, HolidayProvider } from "../src/providers/holidays.js";

const response = (data: unknown) =>
  new Response(JSON.stringify(data), { status: 200 });

describe("HolidayProvider", () => {
  it("filters regions, labels weekend observances, and returns bridge leave dates", async () => {
    const calls: string[] = [];
    const fetchFn: typeof fetch = async (input) => {
      calls.push(String(input));
      return response(
        String(input).includes("/2026/")
          ? [
              { date: "2026-01-01", name: "New Year", global: true },
              {
                date: "2026-05-01",
                name: "Madrid Day",
                global: false,
                counties: ["ES-MD"],
              },
              { date: "2026-05-03", name: "Sunday observance", global: true },
              { date: "2026-05-07", name: "Thursday holiday", global: true },
              {
                date: "2026-05-09",
                name: "Other region",
                global: false,
                counties: ["ES-CT"],
              },
            ]
          : [],
      );
    };
    const report = await new HolidayProvider(
      new TtlCache(),
      fetchFn,
    ).getHolidays({ date: "2026-05-01", region: "es-md", vacationDays: 2 });
    assert.deepEqual(
      report.holidays.map((h) => h.date),
      ["2026-01-01", "2026-05-01", "2026-05-03", "2026-05-07"],
    );
    assert.equal(
      report.holidays.find((h) => h.date === "2026-05-03")?.workingDayOff,
      false,
    );
    assert.equal(report.nextHoliday?.date, "2026-05-01");
    assert.equal(
      report.bridges.some((b) => b.leaveDates.includes("2026-05-08")),
      true,
    );
    assert.equal(calls.length, 2);
    assert.match(formatHolidays(report), /weekend observance/);
  });

  it("finds nine consecutive days off for four vacation days and excludes past recommendations", async () => {
    const fetchFn: typeof fetch = async (input) =>
      response(
        String(input).includes("/2026/")
          ? [{ date: "2026-01-05", name: "Monday holiday", global: true }]
          : [],
      );
    const report = await new HolidayProvider(
      new TtlCache(),
      fetchFn,
    ).getHolidays({ date: "2026-01-03", vacationDays: 4 });
    const nineDay = report.vacationRecommendations.find(
      (x) => x.daysOff === 9 && x.vacationDays === 4,
    );
    assert.ok(nineDay);
    assert.equal(nineDay.startDate, "2026-01-03");
    assert.deepEqual(nineDay.leaveDates, [
      "2026-01-06",
      "2026-01-07",
      "2026-01-08",
      "2026-01-09",
    ]);
    assert.ok(
      report.vacationRecommendations.every((x) => x.startDate >= "2026-01-03"),
    );
  });

  it("finds the next holiday across a year boundary without recommending past days", async () => {
    const fetchFn: typeof fetch = async (input) =>
      response(
        String(input).includes("/2027/")
          ? [{ date: "2027-01-01", name: "New Year", global: true }]
          : [{ date: "2026-01-01", name: "Past holiday", global: true }],
      );
    const report = await new HolidayProvider(
      new TtlCache(),
      fetchFn,
    ).getHolidays({ date: "2026-12-31", vacationDays: 1 });
    assert.equal(report.nextHoliday?.date, "2027-01-01");
    assert.ok(
      report.vacationRecommendations.every((x) => x.startDate >= "2026-12-31"),
    );
  });

  it("rejects malformed upstream holiday dates", async () => {
    const fetchFn: typeof fetch = async () =>
      response([{ date: "bad-date", name: "Bad" }]);
    await assert.rejects(
      () =>
        new HolidayProvider(new TtlCache(), fetchFn).getHolidays({
          date: "2026-01-01",
        }),
      /YYYY-MM-DD/,
    );
  });
});
