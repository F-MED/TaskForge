import {
  Activity,
  ArrowRight,
  Boxes,
  Braces,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Database,
  FileText,
  Hash,
  Layers3,
  LayoutDashboard,
  Menu,
  OctagonAlert,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Repeat2,
  Search,
  Server,
  SquareSigma,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  bins,
  clock,
  type Detail,
  dateTime,
  examples,
  type Job,
  type Kind,
  labels,
  relative,
  type Snapshot,
  type State,
  types,
  waiting,
} from "./model";

const pages = [
  ["Overview", LayoutDashboard],
  ["All tasks", Layers3],
  ["Schedules", CalendarClock],
  ["Workers", Server],
  ["Dead letters", OctagonAlert],
] as const;
type Page = (typeof pages)[number][0];
const icons = { JSON: Braces, WORDS: FileText, NUMBERS: SquareSigma, CHECKSUM: Hash };
const blank: Snapshot = { now: 0, paused: false, mode: "", jobs: [], workers: [], ticks: [] };
type Update = (path: string, body: object) => Promise<void>;
function Status({ state }: { state: State }) {
  return (
    <span className={`status ${state}`}>
      <i />
      {labels[state]}
    </span>
  );
}
function Graph({ snapshot }: { snapshot: Snapshot }) {
  const [minutes, setMinutes] = useState(60);
  const [hover, highlight] = useState(-1);
  const cols = bins(snapshot.ticks, snapshot.now, minutes);
  const high = Math.max(4, Math.ceil(Math.max(...cols.map((b) => Math.max(b.ok, b.fail))) / 4) * 4);
  const line = (key: "ok" | "fail") =>
    cols.map((b, i) => `${i === 0 ? "M" : "L"}${i * 20},${160 - (b[key] * 160) / high}`).join(" ");
  return (
    <section className="card graph">
      <div className="line">
        <h2>Task activity</h2>
        <select
          aria-label="Activity range"
          value={minutes}
          onChange={(e) => setMinutes(+e.target.value)}
        >
          {[15, 30, 60].map((n) => (
            <option key={n} value={n}>
              Last {n} min
            </option>
          ))}
        </select>
      </div>
      <div className="legend">
        <span>
          <i />
          Succeeded
        </span>
        <span>
          <i />
          Failed attempts
        </span>
      </div>
      <div className="plot" onPointerLeave={() => highlight(-1)}>
        {[4, 3, 2, 1, 0].map((n) => (
          <div key={n} className="gridline">
            <span>{(high * n) / 4}</span>
          </div>
        ))}
        <svg
          viewBox="0 0 580 160"
          preserveAspectRatio="none"
          role="img"
          aria-label="Outcomes per time interval"
        >
          <defs>
            <linearGradient id="area" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#ff804c" stopOpacity=".34" />
              <stop offset="100%" stopColor="#ff804c" stopOpacity=".01" />
            </linearGradient>
          </defs>
          <path d={`${line("ok")} L580,160 L0,160Z`} fill="url(#area)" />
          <path d={line("ok")} stroke="#ff8954" />
          <path d={line("fail")} stroke="#bd99ff" />
        </svg>
        <div className="targets">
          {cols.map((b) => (
            <div key={b.at} onPointerEnter={() => highlight(cols.indexOf(b))} />
          ))}
        </div>
        {hover >= 0 && (
          <div className="tip" style={{ left: `${Math.min(75, (hover * 100) / 30)}%` }}>
            {clock(cols[hover].at)} · {cols[hover].ok} succeeded · {cols[hover].fail} failed
          </div>
        )}
      </div>
      <div className="ticks">
        {[0, 6, 12, 18, 24].map((i) => (
          <span key={i}>{clock(cols[i].at)}</span>
        ))}
        <span>Now</span>
      </div>
    </section>
  );
}

function Composer({ submit }: { submit: Update }) {
  const [kind, setKind] = useState<Kind>("WORDS");
  const [payload, write] = useState(examples.WORDS);
  function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const n = (key: string) => Number(form.get(key));
    void submit("tasks", {
      kind,
      payload,
      name: form.get("name"),
      maxAttempts: n("attempts"),
      failFirst: n("failures"),
      delaySeconds: n("delay"),
      repeatSeconds: n("repeat"),
    });
  }
  return (
    <form onSubmit={send}>
      <label>
        Task name
        <input
          name="name"
          required
          maxLength={80}
          pattern=".*\S.*"
          placeholder="e.g. Weekly sales report"
        />
      </label>
      <label>
        Handler
        <select
          value={kind}
          onChange={(e) => {
            const next = e.target.value as Kind;
            setKind(next);
            write(examples[next]);
          }}
        >
          {Object.entries(types).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Input
        <textarea
          required
          rows={3}
          maxLength={8192}
          value={payload}
          onChange={(e) => write(e.target.value)}
        />
      </label>
      <div className="fields">
        <label>
          Start delay (seconds)
          <input name="delay" type="number" min={0} max={604800} required defaultValue={0} />
        </label>
        <label>
          Repeat
          <select name="repeat">
            <option value="0">Run once</option>
            <option value="30">Every 30 seconds</option>
            <option value="60">Every minute</option>
            <option value="3600">Every hour</option>
            <option value="86400">Every day</option>
          </select>
        </label>
        <label>
          Max attempts
          <input name="attempts" type="number" min={1} max={5} required defaultValue={3} />
        </label>
        <label>
          Simulated failures
          <input name="failures" type="number" min={0} max={5} required defaultValue={0} />
        </label>
      </div>
      <p>Failures run first. Retries wait 2, 4, 8 and 16 seconds. Use sample data only.</p>
      <button type="submit" className="primary">
        <Plus />
        Create task
      </button>
    </form>
  );
}
function Inspect({ detail, submit }: { detail: Detail; submit: Update }) {
  const { job, events, payload } = detail;
  const [confirm, ask] = useState(false);
  const dead = job.status === "DEAD";
  return (
    <>
      <div className="line">
        <h3>{job.name}</h3>
        <Status state={job.status} />
      </div>
      <p>
        {types[job.kind]} · Attempt {job.attempts} of {job.maxAttempts}
      </p>
      <code>{job.id}</code>
      {waiting(job) && <p>Due {dateTime(job.dueAt)}</p>}
      {job.repeatSeconds > 0 && <p>Repeats every {job.repeatSeconds}s after success</p>}
      <h4>Input</h4>
      <pre>{payload}</pre>
      {job.result && (
        <>
          <h4>Result</h4>
          <pre>{job.result}</pre>
        </>
      )}
      {job.error && <p className="error">{job.error}</p>}
      {(dead || waiting(job) || job.status === "RUNNING") && (
        <div className="confirm">
          {confirm ? (
            <>
              <p>
                {dead
                  ? "Clear simulated failures and try the original input again?"
                  : "Stop this task and any future runs? A running result will be discarded."}
              </p>
              <div className="line">
                <button type="button" onClick={() => ask(false)}>
                  Go back
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={() => submit(`tasks/${job.id}/${dead ? "redrive" : "cancel"}`, {})}
                >
                  {dead ? "Confirm redrive" : "Confirm cancellation"}
                </button>
              </div>
            </>
          ) : (
            <button type="button" onClick={() => ask(true)}>
              {dead ? (
                <>
                  <RefreshCw />
                  Redrive task
                </>
              ) : (
                <>
                  <X />
                  Cancel task
                </>
              )}
            </button>
          )}
        </div>
      )}
      <h4>Run history</h4>
      {events.map((e) => (
        <div className="event" key={`${e.at}-${e.state}-${e.attempt}`}>
          <div className="line">
            <Status state={e.state} />
            <small>{dateTime(e.at)}</small>
          </div>
          <p>{e.detail}</p>
        </div>
      ))}
    </>
  );
}
export default function App() {
  const [page, changePage] = useState<Page>("Overview");
  const [data, setData] = useState(blank);
  const [modal, open] = useState("");
  const [detail, inspect] = useState<Detail>();
  const [menu, expand] = useState(false);
  const [filter, choose] = useState("");
  const [query, search] = useState("");
  const [offset, skip] = useState(0);
  const [online, connect] = useState(false);
  const [error, report] = useState("");
  const [busy, lock] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const serial = useRef(0);
  const load = useCallback(async () => {
    const token = ++serial.current;
    try {
      const snap = await api<Snapshot>("overview");
      if (token === serial.current) {
        setData(snap);
        connect(true);
      }
    } catch {
      if (token === serial.current) connect(false);
    }
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(load, 2500);
    return () => clearInterval(timer);
  }, [load]);
  useEffect(() => {
    if (!modal) {
      dialog.current?.close();
      return;
    }
    dialog.current?.showModal();
    if (modal === "New task" || modal === "Quick guide") return;
    let version = 0;
    const refresh = async () => {
      const request = ++version;
      try {
        const info = await api<Detail>(`tasks/${modal}`);
        if (request === version) {
          inspect(info);
          report((message) => (message.startsWith("Unable to load") ? "" : message));
        }
      } catch {
        if (request === version) report("Unable to load the task. Retrying…");
      }
    };
    void refresh();
    const timer = setInterval(refresh, 2500);
    return () => {
      version++;
      clearInterval(timer);
    };
  }, [modal]);
  function close() {
    open("");
    inspect(undefined);
    report("");
  }
  function nav(target: Page, value = "") {
    changePage(target);
    expand(false);
    skip(0);
    search("");
    choose(value);
  }
  const submit: Update = async (path, body) => {
    lock(true);
    report("");
    try {
      const response = await api<Job>(path, body);
      close();
      await load();
      if (path === "tasks") {
        nav("All tasks");
        open(response.id);
      }
    } catch (err) {
      report((err as Error).message);
    } finally {
      lock(false);
    }
  };
  const { jobs, workers, now } = data;
  const isHome = page === "Overview",
    isWorkers = page === "Workers",
    isDead = page === "Dead letters";
  const dead = jobs.filter((j) => j.status === "DEAD").length;
  const active = jobs.filter((j) => j.status === "RUNNING");
  const visible = jobs.filter(
    (j) =>
      (!isDead || j.status === "DEAD") &&
      (page !== "Schedules" || waiting(j) || (j.repeatSeconds > 0 && j.status === "RUNNING")) &&
      (!filter || j.status === filter) &&
      [j.name, j.id, j.worker, types[j.kind]].join(" ").toLowerCase().includes(query.toLowerCase()),
  );
  const start = Math.min(offset, Math.floor(Math.max(visible.length - 1, 0) / 10) * 10);
  const ordered =
    isHome || page === "Schedules"
      ? [...visible].sort(
          (a, b) =>
            Math.max(b.finishedAt ?? 0, b.createdAt) - Math.max(a.finishedAt ?? 0, a.createdAt),
        )
      : visible;
  const metrics = [
    ["Total tasks", jobs.length, Boxes, "", "neutral"],
    ["Running", active.length, Activity, "RUNNING", "orange"],
    [
      "Succeeded",
      jobs.filter((j) => j.status === "SUCCEEDED").length,
      CheckCircle2,
      "SUCCEEDED",
      "green",
    ],
    ["Dead letters", dead, OctagonAlert, "DEAD", "purple"],
  ] as const;
  return (
    <div className="shell">
      <aside className={menu ? "expanded" : ""}>
        <div className="brand">
          <img src="/mark.svg" alt="" width="34" height="34" />
          TaskForge
        </div>
        <div className="section">Workspace</div>
        <nav>
          {pages.map(([name, Icon]) => (
            <button
              key={name}
              type="button"
              aria-current={page === name ? "page" : undefined}
              onClick={() => nav(name)}
            >
              <Icon />
              {name}
              {name === "Dead letters" && <b>{dead}</b>}
            </button>
          ))}
        </nav>
        <div className="bottom">
          <button
            type="button"
            onClick={() => {
              expand(false);
              open("Quick guide");
            }}
          >
            <CircleHelp />
            Quick guide
          </button>
          <div className="stack">
            <Database />
            <div>
              <strong>{data.mode || "Starting"} mode</strong>
              <small>
                {data.mode === "Distributed" ? "PostgreSQL · RabbitMQ" : "Embedded queue · H2"}
              </small>
            </div>
          </div>
        </div>
      </aside>
      <main>
        <header>
          <button
            type="button"
            className="mobile"
            aria-label="Toggle navigation"
            onClick={() => expand(!menu)}
          >
            {menu ? <X /> : <Menu />}
          </button>
          <span className="crumb">
            TaskForge <ChevronRight /> <strong>{page}</strong>
          </span>
          <div className="right">
            <span className={online ? "live" : "offline"}>
              <i />
              {online ? "Live" : "Reconnecting"}
            </span>
            <button type="button" className="icon" aria-label="Refresh" onClick={load}>
              <RefreshCw />
            </button>
          </div>
        </header>
        <div className="content">
          <div className="line heading">
            <h1>{page}</h1>
            <div className="actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => submit(data.paused ? "queue/resume" : "queue/pause", {})}
              >
                {data.paused ? (
                  <>
                    <Play />
                    Resume queue
                  </>
                ) : (
                  <>
                    <Pause />
                    Pause queue
                  </>
                )}
              </button>
              <button type="button" className="primary" onClick={() => open("New task")}>
                <Plus />
                New task
              </button>
            </div>
          </div>
          {!online && (
            <p className="banner">Waiting for the scheduler. Reconnecting automatically…</p>
          )}
          {data.paused && (
            <p className="banner">
              Queue paused. Running tasks can finish. Scheduled work waits for resume.
            </p>
          )}
          {error && !modal && <p role="alert">{error}</p>}
          {isHome && (
            <div className="metrics">
              {metrics.map(([label, value, Icon, status, color]) => (
                <button
                  key={label}
                  type="button"
                  className={`card metric ${color}`}
                  onClick={() =>
                    nav(
                      status === "DEAD" ? "Dead letters" : "All tasks",
                      status === "DEAD" ? "" : status,
                    )
                  }
                >
                  <span>
                    <Icon />
                    {label}
                  </span>
                  <strong>{value}</strong>
                  <ChevronRight />
                </button>
              ))}
            </div>
          )}
          {(isHome || isWorkers) && (
            <div className={isHome ? "panes" : ""}>
              {isHome && <Graph snapshot={data} />}
              <section className="card workers">
                <div className="line">
                  <h2>Worker pool</h2>
                  <span className="count">{workers.length} online</span>
                </div>
                {!workers.length && <p>No recent heartbeats</p>}
                {workers.slice(0, isHome ? 3 : workers.length).map((w) => {
                  const running = active.find((j) => j.worker === w);
                  return (
                    <button
                      type="button"
                      key={w}
                      className="worker"
                      onClick={() => (running ? open(running.id) : nav("Workers"))}
                    >
                      <span className="tile">
                        <Server />
                      </span>
                      <span>
                        <strong>{w}</strong>
                        <small>{running?.name ?? "Ready for work"}</small>
                      </span>
                      <span className={running ? "working" : "idle"}>
                        <i />
                        {running ? "Busy" : "Idle"}
                      </span>
                    </button>
                  );
                })}
                {isHome && (
                  <button type="button" className="link" onClick={() => nav("Workers")}>
                    View all workers
                    <ArrowRight />
                  </button>
                )}
              </section>
            </div>
          )}
          {!isWorkers && (
            <section className="card tasklist">
              <div className="line toolbar">
                <h2>
                  {isHome
                    ? "Recent tasks"
                    : isDead
                      ? "Exhausted tasks"
                      : page === "Schedules"
                        ? "Upcoming runs"
                        : "Task history"}
                </h2>
                {isHome ? (
                  <button type="button" className="link" onClick={() => nav("All tasks")}>
                    View all tasks
                    <ArrowRight />
                  </button>
                ) : (
                  <div className="actions">
                    <label className="search">
                      <Search />
                      <input
                        type="search"
                        placeholder="Search tasks"
                        aria-label="Search tasks"
                        value={query}
                        onChange={(e) => {
                          search(e.target.value);
                          skip(0);
                        }}
                      />
                    </label>
                    {!isDead && (
                      <select
                        value={filter}
                        aria-label="Filter status"
                        onChange={(e) => {
                          choose(e.target.value);
                          skip(0);
                        }}
                      >
                        <option value="">All statuses</option>
                        {Object.entries(labels).map(([k, v]) => (
                          <option value={k} key={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}
              </div>
              <div className="table">
                <table>
                  <thead>
                    <tr>
                      <th>Task name</th>
                      <th>Status</th>
                      <th>Worker</th>
                      <th>Attempts</th>
                      <th>{page === "Schedules" ? "Due" : "Created"}</th>
                      <th aria-label="Inspect" />
                    </tr>
                  </thead>
                  <tbody>
                    {ordered.slice(start, start + (isHome ? 6 : 10)).map((j) => {
                      const Icon = icons[j.kind];
                      return (
                        <tr key={j.id}>
                          <td>
                            <button className="job" type="button" onClick={() => open(j.id)}>
                              <span className="tile">
                                <Icon />
                              </span>
                              <span>
                                <strong>{j.name}</strong>
                                <small>
                                  {types[j.kind]}
                                  {j.repeatSeconds > 0 && <Repeat2 aria-label="Recurring" />}
                                </small>
                              </span>
                            </button>
                          </td>
                          <td>
                            <Status state={j.status} />
                          </td>
                          <td>{j.worker ?? "—"}</td>
                          <td>
                            {j.attempts} / {j.maxAttempts}
                          </td>
                          <td>{relative(page === "Schedules" ? j.dueAt : j.createdAt, now)}</td>
                          <td>
                            <button
                              type="button"
                              className="icon"
                              aria-label={`Inspect ${j.name}`}
                              onClick={() => open(j.id)}
                            >
                              <ChevronRight />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {!visible.length && <p className="empty">No matching tasks</p>}
              {!isHome && (
                <div className="line pager">
                  <small>{visible.length} tasks · Latest 500</small>
                  <div className="actions">
                    <button
                      type="button"
                      aria-label="Previous page"
                      disabled={!start}
                      onClick={() => skip(start - 10)}
                    >
                      <ChevronLeft />
                    </button>
                    <button
                      type="button"
                      aria-label="Next page"
                      disabled={start + 10 >= visible.length}
                      onClick={() => skip(start + 10)}
                    >
                      <ChevronRight />
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </main>
      <dialog ref={dialog} onCancel={close} aria-labelledby="title">
        <div className="line">
          <h2 id="title">
            {modal === "New task" || modal === "Quick guide" ? modal : "Task details"}
          </h2>
          <button type="button" aria-label="Close" className="icon" onClick={close}>
            <X />
          </button>
        </div>
        <fieldset disabled={busy}>
          {modal === "New task" ? (
            <Composer submit={submit} />
          ) : modal === "Quick guide" ? (
            <>
              <h3>Try a retry</h3>
              <p>
                Create a task with one simulated failure and three attempts. Its history will show a
                two-second wait before the next attempt.
              </p>
              <h3>Inspect a dead letter</h3>
              <p>
                Set simulated failures equal to the attempt limit. Redrive the task to retry without
                injected failures. Invalid input still needs a new task.
              </p>
              <h3>Monitor the queue</h3>
              <p>
                Overview counts the latest 500 tasks. Activity tracks successful and failed attempts
                in the selected window. A worker disappears after ten seconds without a heartbeat.
              </p>
              <p>This is a shared demo. All viewers can read inputs and control the queue.</p>
            </>
          ) : detail ? (
            <Inspect detail={detail} submit={submit} />
          ) : (
            <p>Loading…</p>
          )}
        </fieldset>
        {error && <p role="alert">{error}</p>}
      </dialog>
    </div>
  );
}
