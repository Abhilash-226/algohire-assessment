import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
type Dict = Record<string, any>;
const size = (a: Dict) => Object.keys(a || {}).length;
const labels = [
  "Applications",
  "Allocate seats",
  "Admit cards",
  "Scan sheets",
  "Score papers",
  "Revise key",
  "Publish results",
];
const services = ["intake", "exam", "grading", "results", "notify"];
const count = (n: number) => String(n || 0).padStart(2, "0");
function App() {
  const [run, setRun] = useState("demo"),
    [data, setData] = useState<Dict>({}),
    [tab, setTab] = useState("Overview"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [trace, setTrace] = useState<any[]>([]);
  const [crash, setCrash] = useState(false);
  async function request(
    service: string,
    op: string,
    body?: Dict,
    target = run,
  ) {
    const r = await fetch("/api/" + service + "/" + target + "/" + op, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: "Bearer board-demo",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw Error((await r.json()).error || "Request failed");
    return op === "card" ? r.blob() : r.json();
  }
  useEffect(() => {
    let live = true;
    async function refresh() {
      try {
        const result = await Promise.all(
          services.map((s) => request(s, "state")),
        );
        if (live)
          setData(Object.fromEntries(services.map((s, i) => [s, result[i]])));
        if (tab === "Event log") {
          const events = await Promise.all(
            services.map(async (s) =>
              (await request(s, "trace")).map((e: Dict) => ({
                ...e,
                source: s,
              })),
            ),
          );
          if (live) setTrace(events.flat());
        }
      } catch (e) {
        if (live) setError(String(e));
      }
    }
    refresh();
    const t = setInterval(refresh, 1800);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [run, tab]);
  const {
    intake: i = {},
    exam: e = {},
    grading: g = {},
    results: r = {},
    notify: no = {},
  } = data;
  const n = size(i.people),
    cards = size(e.cards),
    sheets = size(g.sheets),
    scores = size(g.runs?.[g.key]?.marks);
  const step =
    !n || i.payments?.C0001?.status !== "SUCCESS"
      ? 0
      : !e.seats
        ? 1
        : cards < n
          ? 2
          : sheets < n
            ? 3
            : !g.runs?.[1]?.complete
              ? 4
              : !r.rows
                ? 5
                : !r.published
                  ? 6
                  : 7;
  const selected = r.published
    ? r.rows?.find((x: Dict) => x.id === "C0001")
    : null;
  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  function start(form?: FormData) {
    return act(async () => {
      const next = "exam-" + Date.now();
      const candidate = form
        ? {
            name: form.get("name"),
            dob: form.get("dob"),
            prefs: String(form.get("prefs")).split("").map(Number),
            ground: form.has("ground"),
            scribe: form.has("scribe"),
          }
        : {};
      await request("intake", "start", { n: 30, seed: 42, ...candidate }, next);
      setData({});
      setRun(next);
      setTab("Overview");
    });
  }
  async function advance() {
    if (!n) return;
    if (step === 0) {
      await request("intake", "pay", { id: "C0001", timeout: true });
      await request("intake", "callback", { id: "C0001" });
    }
    if (step === 1) {
      if (crash) await request("exam", "crash", { worker: "cards", index: 15 });
      await request("exam", "allocate", {});
    }
    if (step === 3) {
      const rows = Object.keys(e.people).map((id, k) => ({
        id,
        answers: Array.from({ length: 150 }, (_, j) =>
          j % ((k % 6) + 2) === 0 ? "ABCD-"[(k + j * 2) % 5] : "ABCD"[j % 4],
        ).join(""),
      }));
      await request("grading", "part", {
        batch: "local",
        total: 1,
        index: 0,
        content: JSON.stringify(rows),
      });
      await request("grading", "finish", { batch: "local" });
    }
    if (step === 4 || step === 5)
      await request("grading", "key", { v: step === 4 ? 1 : 2 });
    if (step === 6) await request("results", "publish", {});
  }
  async function card() {
    const blob = await request("exam", "card");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "C0001.pdf";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  const controls = [
    "Confirm payment",
    "Start allocation",
    "Generating PDFs…",
    "Upload sheets",
    "Score provisional key",
    "Apply final key",
    "Publish now",
    "View candidate",
  ];
  return (
    <>
      <header>
        <div className="bar">
          <b>
            <em>PH</em> ParikshaHub
          </b>
          <span className="badge">● &nbsp; Local sandbox</span>
        </div>
      </header>
      <main>
        <nav>
          {["Overview", "Candidate", "Event log", "Application"].map((k) => (
            <button
              key={k}
              className={tab === k ? "active" : ""}
              onClick={() => setTab(k)}
            >
              {k}
            </button>
          ))}
        </nav>
        <div className="bar title">
          <div>
            <small>
              SAPTAGIRI RECRUITMENT BOARD &nbsp; / &nbsp; {run.toUpperCase()}
            </small>
            <h1>
              {tab === "Overview"
                ? "Examination desk"
                : tab === "Candidate"
                  ? "Candidate record"
                  : tab === "Application"
                    ? "New application"
                    : "Event log"}
            </h1>
          </div>
          <div>
            {run !== "demo" && (
              <button
                className="link"
                onClick={() => {
                  setData({});
                  setRun("demo");
                }}
              >
                Demo
              </button>
            )}
            <button disabled={busy} onClick={() => start()}>
              + New examination
            </button>
          </div>
        </div>
        {error && <p className="warning">{error}</p>}
        {tab === "Application" ? (
          <article>
            <h2>Register a synthetic candidate</h2>
            <p>
              Start a new exam with this application and 29 fee-waived fixtures.
              Use fictional details only.
            </p>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                start(new FormData(event.currentTarget));
              }}
            >
              <label>
                Candidate name{" "}
                <input
                  name="name"
                  defaultValue="Asha Rao"
                  maxLength={50}
                  required
                />
              </label>
              <label>
                Date of birth{" "}
                <input
                  type="date"
                  name="dob"
                  defaultValue="2001-04-01"
                  required
                />
              </label>
              <label>
                District preferences{" "}
                <select name="prefs">
                  {["012", "021", "102", "120", "201", "210"].map((v) => (
                    <option key={v} value={v}>
                      {v
                        .split("")
                        .map((x) => "District " + (+x + 1))
                        .join(" → ")}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <input type="checkbox" name="ground" /> Ground floor
              </label>
              <label>
                <input type="checkbox" name="scribe" /> Scribe
              </label>
              <button disabled={busy}>Submit application</button>
            </form>
          </article>
        ) : tab === "Overview" ? (
          <>
            <section className="stats">
              {[
                ["Candidates", n],
                ["Seats assigned", size(e.seats)],
                ["Admit cards", cards],
                ["Papers scored", scores],
              ].map(([label, value]) => (
                <article key={label}>
                  <small>{label}</small>
                  <strong>{count(+value)}</strong>
                  <progress max={n || 1} value={+value} />
                </article>
              ))}
            </section>
            <section className="columns">
              <article>
                <div className="bar">
                  <h2>Exam progress</h2>
                  <small>{step} of 7 complete</small>
                </div>
                {labels.map((l, k) => (
                  <div className="row" key={l}>
                    <i className={step > k ? "done" : ""}>
                      {step > k ? "✓" : k + 1}
                    </i>
                    <b>{l}</b>
                    <small>
                      {step > k
                        ? "Complete"
                        : step === k
                          ? "Current"
                          : "Waiting"}
                    </small>
                  </div>
                ))}
              </article>
              <div>
                <article className="focus">
                  <small>
                    {step === 7 ? "PUBLICATION CONFIRMED" : "NEXT ACTION"}
                  </small>
                  <h2>{step === 7 ? "Results are live" : labels[step]}</h2>
                  <p>
                    {
                      [
                        "Confirm the first candidate’s simulated ₹500 payment. The remaining applicants have fee waivers.",
                        "Assign accessible seats across three districts and three shifts.",
                        "The worker resumes any interrupted jobs automatically.",
                        "Submit a synthetic 150-question sheet for each candidate.",
                        "Calculate raw marks and shift statistics.",
                        "Change three answers and drop question 120.",
                        "Release the final ranked scores to candidates.",
                        size(no.receipts) +
                          " delivery confirmations recorded. Open the first candidate’s score and review their mark changes.",
                      ][step]
                    }
                  </p>
                  {step === 1 && (
                    <label>
                      <input
                        type="checkbox"
                        checked={crash}
                        onChange={(e) => setCrash(e.target.checked)}
                      />{" "}
                      Kill PDF worker at card 15
                    </label>
                  )}
                  <button
                    disabled={!n || busy || step === 2}
                    onClick={() =>
                      step === 7 ? setTab("Candidate") : act(advance)
                    }
                  >
                    {controls[step]} →
                  </button>
                </article>
                <article>
                  <h2>Processing</h2>
                  {[
                    ["PDF generation", cards],
                    ["Sheet ingestion", sheets],
                    ["Final scores", size(g.runs?.[2]?.marks)],
                  ].map(([k, v]) => (
                    <div className="meter" key={k}>
                      <div className="bar">
                        <span>{k}</span>
                        <small>
                          {v} / {n}
                        </small>
                      </div>
                      <progress value={+v} max={n || 1} />
                    </div>
                  ))}
                </article>
              </div>
            </section>
          </>
        ) : tab === "Candidate" ? (
          <section className="columns">
            <article>
              <small>APPLICATION • C0001</small>
              <h2>{i.people?.C0001?.name}</h2>
              <p>
                {e.seats?.C0001
                  ? "Centre " +
                    e.seats.C0001.hall +
                    " · Shift " +
                    e.seats.C0001.shift +
                    " · Seat " +
                    e.seats.C0001.seat
                  : "Waiting for allocation"}
              </p>
              <button disabled={!e.cards?.C0001} onClick={() => act(card)}>
                Download admit card ↓
              </button>
              {e.cards?.C0001 && (
                <p>
                  <a
                    href={"/verify/" + e.cards.C0001.token}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Verify card v{e.cards.C0001.version}
                  </a>
                </p>
              )}
              {e.cards?.C0001 && (
                <label>
                  Replace synthetic photo{" "}
                  <input
                    type="file"
                    accept="image/jpeg,image/png"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      act(async () => {
                        if (file.size > 350000)
                          throw Error("Use a photo under 350 KB");
                        const bitmap = await createImageBitmap(file);
                        const canvas = document.createElement("canvas");
                        canvas.width = 180;
                        canvas.height = 220;
                        canvas
                          .getContext("2d")!
                          .drawImage(bitmap, 0, 0, 180, 220);
                        bitmap.close();
                        await request("exam", "photo", {
                          id: "C0001",
                          photo: canvas.toDataURL("image/jpeg").split(",")[1],
                        });
                      });
                    }}
                  />
                </label>
              )}
              <h2>Score changes</h2>
              {selected
                ? selected.changes.map((c: Dict) => (
                    <div className="row" key={c.q}>
                      <b>Question {c.q}</b>
                      <span>
                        {c.from} → {c.to}
                      </span>
                    </div>
                  ))
                : "Results are sealed"}
            </article>
            <article className="focus">
              <small>FINAL RESULT</small>
              <h2>{selected ? "Rank " + selected.rank : "Pending"}</h2>
              {selected && (
                <>
                  <p>
                    Revision {r.revision} · {r.revisions?.[r.revision]?.reason}
                  </p>
                  <p>Raw marks &nbsp; {selected.raw}</p>
                  <p>
                    Normalised marks &nbsp; {selected.normalised.toFixed(2)}
                  </p>
                  <p>
                    {selected.rank <= r.vacancies ? "Selected" : "Not selected"}{" "}
                    · Key v{selected.keyVersion}
                  </p>
                </>
              )}
            </article>
          </section>
        ) : (
          <article>
            <h2>Outgoing events by service</h2>
            <p>Latest 100 per service, ordered by local sequence.</p>
            {trace.map((t) => (
              <div className="row" key={t.event}>
                <small>#{t.seq}</small>
                <b>{t.type}</b>
                <span>
                  {t.source} → {t.target}
                </span>
                <small>{t.sent ? "Sent" : "Pending"}</small>
              </div>
            ))}
          </article>
        )}
        <footer>
          ParikshaHub &nbsp; / &nbsp; Synthetic records only &nbsp; · &nbsp;
          Administrator demo
        </footer>
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
