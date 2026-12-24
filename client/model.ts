export const labels = {
  QUEUED: "Queued",
  RUNNING: "Running",
  SUCCEEDED: "Succeeded",
  RETRYING: "Retrying",
  DEAD: "Dead letter",
  CANCELLED: "Cancelled",
};
export const types = {
  WORDS: "Word count",
  NUMBERS: "Number summary",
  JSON: "Compact JSON",
  CHECKSUM: "SHA-256 checksum",
};
export const examples = {
  WORDS: "A small task is still a task.",
  NUMBERS: "15, 28, 36, 72",
  JSON: '{ "batch": 42, "region": "west" }',
  CHECKSUM: "Check this manifest",
};
export type State = keyof typeof labels;
export type Kind = keyof typeof types;
export type Job = {
  id: string;
  name: string;
  kind: Kind;
  createdAt: number;
  dueAt: number;
  status: State;
  attempts: number;
  maxAttempts: number;
  failFirst: number;
  repeatSeconds: number;
  worker: string | null;
  finishedAt: number | null;
  result: string | null;
  error: string | null;
};
export type Tick = { at: number; state: State };
export type Snapshot = {
  now: number;
  paused: boolean;
  mode: string;
  jobs: Job[];
  workers: string[];
  ticks: Tick[];
};
export type Detail = {
  job: Job;
  events: (Tick & { attempt: number; detail: string })[];
  payload: string;
};
export const waiting = (job: Job) => job.status === "QUEUED" || job.status === "RETRYING";
export function dateTime(t: number) {
  return new Date(t).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}
export const clock = (t: number) =>
  new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
export function relative(t: number, now: number) {
  const n = Math.round((t - now) / 1000);
  const a = Math.abs(n);
  const text =
    a < 60
      ? `${a}s`
      : a < 3600
        ? `${Math.floor(a / 60)}m`
        : a < 86400
          ? `${Math.floor(a / 3600)}h`
          : `${Math.floor(a / 86400)}d`;
  return n === 0 ? "Now" : n > 0 ? `in ${text}` : `${text} ago`;
}
export function bins(ticks: Tick[], now: number, minutes: number) {
  const span = minutes * 60000,
    step = span / 30;
  const bars = Array.from({ length: 30 }, (_, i) => ({
    at: now - span + i * step,
    ok: 0,
    fail: 0,
  }));
  for (const t of ticks) {
    const i = Math.min(29, Math.floor((t.at - now + span) / step));
    if (i >= 0) bars[i][t.state === "SUCCEEDED" ? "ok" : "fail"]++;
  }
  return bars;
}
export async function api<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    method: body ? "POST" : "GET",
    headers: { "X-TaskForge": "dashboard", "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(6000),
  });
  if (response.status === 409) throw Error("This task already changed. Review its latest status.");
  if (!response.ok) throw Error("Request failed. Check the inputs and server connection.");
  return response.json();
}
