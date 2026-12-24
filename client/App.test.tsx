import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "./App";
import { bins, type Job, relative, type Snapshot } from "./model";

function defer() {
  let resolve!: (r: Response) => void, reject!: (e: Error) => void;
  const promise = new Promise<Response>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const now = Date.UTC(2026, 2, 1);
const template: Job = {
  id: "0",
  name: "Digest",
  kind: "WORDS",
  createdAt: now,
  dueAt: now + 60000,
  status: "QUEUED",
  attempts: 0,
  maxAttempts: 3,
  failFirst: 1,
  repeatSeconds: 60,
  worker: null,
  finishedAt: null,
  result: null,
  error: null,
};
const jobs: Job[] = [
  template,
  { ...template, id: "1", name: "Archive", status: "RUNNING", worker: "alpha" },
  {
    ...template,
    id: "2",
    name: "Import",
    status: "DEAD",
    error: "Invalid",
    finishedAt: now,
    repeatSeconds: 0,
  },
  ...Array.from(
    { length: 9 },
    (_, i): Job => ({
      ...template,
      id: String(i + 3),
      name: `Report ${i}`,
      status: "SUCCEEDED",
      repeatSeconds: 0,
      finishedAt: now - 5000,
      result: "42",
    }),
  ),
];
const snap: Snapshot = {
  jobs,
  paused: false,
  mode: "Distributed",
  now,
  workers: ["alpha", "beta"],
  ticks: [
    { at: now, state: "DEAD" },
    { at: now - 3000, state: "SUCCEEDED" },
  ],
};
const ok = (data: unknown) => Response.json(data);
const http = vi.fn(async (path: string, _init?: RequestInit) => {
  if (path === "/api/overview") return ok(snap);
  const job = jobs.find((j) => path === `/api/tasks/${j.id}`);
  return job
    ? ok({
        job,
        events: [{ state: "QUEUED", at: now, attempt: 0, detail: "Pending" }],
        payload: "demo",
      })
    : ok(template);
});
const flush = async (ms = 0) => {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });
async function click(name: string | RegExp) {
  fireEvent.click(button(name));
  await flush();
}
function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
async function start() {
  render(<App />);
  await flush();
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  vi.stubGlobal("fetch", http);
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  http.mockClear();
});

it("groups events at the boundaries and formats relative time", () => {
  expect([0, 4000, -60000, 3600000, -86400000].map((t) => relative(t, 0))).toEqual([
    "Now",
    "in 4s",
    "1m ago",
    "in 1h",
    "1d ago",
  ]);
  const bars = bins(
    [...snap.ticks, { at: now - 900001, state: "DEAD" }, { at: now - 900000, state: "SUCCEEDED" }],
    now,
    15,
  );
  expect(bars[0]).toEqual({ at: now - 900000, ok: 1, fail: 0 });
  expect(bars[29]).toMatchObject({ fail: 1, ok: 1 });
});

it("opens the guide and explores a chart interval", async () => {
  await start();
  change("Activity range", "15");
  fireEvent.pointerOver(document.querySelector(".targets div:last-child") as Element);
  expect(screen.getByText(/1 succeeded · 1 failed/)).toBeTruthy();
  fireEvent.pointerOut(document.querySelector(".plot") as Element);
  expect(screen.queryByText(/1 succeeded/)).toBeNull();
  await click("Toggle navigation");
  await click("Quick guide");
  expect(screen.getByText("Try a retry")).toBeTruthy();
  fireEvent(screen.getByRole("dialog"), new Event("cancel"));
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("filters, searches and pages history", async () => {
  await start();
  await click(/^Running/);
  expect(screen.getByText(/1 tasks/)).toBeTruthy();
  change("Filter status", "");
  await click("Next page");
  expect(screen.getByText("Report 8")).toBeTruthy();
  await click("Previous page");
  change("Search tasks", "NO MATCH");
  expect(screen.getByText("No matching tasks")).toBeTruthy();
  await click("Overview");
  await click("View all tasks");
  await click("Inspect Report 0");
  expect(screen.getByText("42")).toBeTruthy();
  await click("Close");
  await click("Schedules");
  expect(screen.getByText("Upcoming runs")).toBeTruthy();
  expect(screen.queryByText("Import")).toBeNull();
});

it("handles idle and busy workers and confirms cancellation", async () => {
  await start();
  await click("View all workers");
  await click(/beta/);
  await click(/alpha/);
  expect(screen.getByText("Pending")).toBeTruthy();
  await click("Cancel task");
  await click("Go back");
  await click("Cancel task");
  await click("Confirm cancellation");
  expect(http).toHaveBeenCalledWith(
    "/api/tasks/1/cancel",
    expect.objectContaining({ method: "POST" }),
  );
});

it("keeps conflicts visible and redrives exhausted tasks", async () => {
  await start();
  fireEvent.click(document.querySelector(".metric.purple") as Element);
  expect(screen.getByText("Exhausted tasks")).toBeTruthy();
  await click(/^Import/);
  expect(screen.getByText("Invalid")).toBeTruthy();
  await click("Redrive task");
  http.mockResolvedValueOnce(new Response(null, { status: 409 }));
  await click("Confirm redrive");
  expect(screen.getByRole("alert").textContent).toContain("already changed");
  await flush(2500);
  expect(screen.getByRole("alert")).toBeTruthy();
  await click("Confirm redrive");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(http).toHaveBeenCalledWith("/api/tasks/2/redrive", expect.anything());
});

it("sends typed settings and opens the newly scheduled job", async () => {
  await start();
  await click("New task");
  change("Handler", "JSON");
  change("Input", "{}");
  change("Task name", "Transform");
  change("Repeat", "60");
  change("Simulated failures", "2");
  await click("Create task");
  expect(http).toHaveBeenCalledWith(
    "/api/tasks",
    expect.objectContaining({
      body: JSON.stringify({
        kind: "JSON",
        payload: "{}",
        name: "Transform",
        maxAttempts: 3,
        failFirst: 2,
        delaySeconds: 0,
        repeatSeconds: 60,
      }),
    }),
  );
  expect(screen.getByText(/^Due /)).toBeTruthy();
  expect(screen.getByText(/Repeats every/)).toBeTruthy();
});

it("surfaces a failed action and reloads the paused state", async () => {
  http.mockRejectedValueOnce(Error("network"));
  await start();
  expect(screen.getByText("Reconnecting")).toBeTruthy();
  await click("Refresh");
  http.mockResolvedValueOnce(new Response(null, { status: 400 }));
  await click("Pause queue");
  expect(screen.getByRole("alert").textContent).toContain("Request failed");
  http.mockResolvedValueOnce(ok({})).mockResolvedValueOnce(ok({ ...snap, paused: true }));
  await click("Pause queue");
  expect(screen.getByText(/Queue paused/)).toBeTruthy();
  await click("Resume queue");
  expect(http).toHaveBeenCalledWith("/api/queue/resume", expect.anything());
});

it("ignores late snapshots and failures after a newer refresh", async () => {
  const first = defer(),
    second = defer();
  http.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  await start();
  await click("Refresh");
  await click("Refresh");
  first.resolve(ok({ ...snap, workers: [] }));
  second.reject(Error("timeout"));
  await flush();
  expect(screen.getByText("2 online")).toBeTruthy();
  expect(screen.getByText("Live")).toBeTruthy();
});

it("recovers a failed detail poll and discards responses after close", async () => {
  await start();
  http.mockRejectedValueOnce(Error("offline"));
  await click("Inspect Digest");
  expect(screen.getByRole("alert").textContent).toContain("Retrying");
  await flush(2500);
  expect(screen.queryByRole("alert")).toBeNull();
  await click("Close");
  for (const fail of [false, true]) {
    const delayed = defer();
    http.mockReturnValueOnce(delayed.promise);
    await click("Inspect Digest");
    await click("Close");
    if (fail) delayed.reject(Error("gone"));
    else delayed.resolve(ok({ job: template, events: [] }));
    await flush();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Run history")).toBeNull();
  }
});

it("mounts the application entry point", async () => {
  document.body.innerHTML = '<div id="root"></div>';
  await act(async () => {
    await import("./main");
  });
  expect(screen.getByRole("heading", { name: "Overview" })).toBeTruthy();
});
