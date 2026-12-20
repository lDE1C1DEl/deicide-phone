/* DEICIDE phone companion. Offline-first: everything is saved on this phone first.
   When paired, a copy is sent (end-to-end encrypted) to the laptop whenever the laptop is on. */
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const LS = "deicide_state_v1";
  const todayIso = () => DSched.iso(new Date());

  // ------------------------------------------------------------------ state
  function guessName() {
    const ua = navigator.userAgent;
    if (/iPhone/.test(ua)) return "iPhone";
    if (/iPad/.test(ua)) return "iPad";
    const m = ua.match(/Android[^;]*;\s*([^;)]+?)(?:\s+Build|\)|;)/);
    return m ? m[1].trim().slice(0, 28) : "Phone";
  }
  function load() {
    let s = {};
    try { s = JSON.parse(localStorage.getItem(LS) || "{}"); } catch (e) {}
    return Object.assign({ rev: 0, deviceId: DSched.uid() + DSched.uid(), deviceName: guessName(), subjects: [], settings: Object.assign({}, DSched.DEFAULTS),
      blocks: [], notes: [], pair: null, ackRev: 0, lastId: "", coreName: "" }, s);
  }
  let S = load();
  let sync = { es: null, asm: null, online: false, lastPing: 0, lastPong: 0, sendTimer: null, lastSend: 0, sending: false };

  function persist() { try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) { toast("Storage is full - delete some notes"); } }
  function changed() { S.rev++; persist(); scheduleSend(); render(); }

  function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 2200); }

  // ------------------------------------------------------------------ tabs
  let tab = "today";
  document.querySelectorAll("nav button").forEach((b) => b.addEventListener("click", () => { tab = b.dataset.tab; document.querySelectorAll("nav button").forEach((x) => x.classList.toggle("on", x === b)); render(); window.scrollTo(0, 0); }));

  function render() {
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("show", t.id === "tab-" + tab));
    ({ today: renderToday, plan: renderPlan, notes: renderNotes, core: renderCore })[tab]();
    renderPill();
  }
  function renderPill() {
    const p = $("#pill");
    if (!S.pair) { p.textContent = "not paired"; p.className = ""; return; }
    p.textContent = sync.online ? `● ${S.coreName || "core"} online` : "○ core offline";
    p.className = sync.online ? "on" : "";
  }

  // ------------------------------------------------------------------ TODAY
  function renderToday() {
    const t = todayIso(), el = $("#tab-today");
    const mine = S.blocks.filter((b) => b.date === t), done = mine.filter((b) => b.done).length;
    const nowM = new Date().getHours() * 60 + new Date().getMinutes();
    const next = mine.find((b) => !b.done && (+b.start.slice(0, 2)) * 60 + +b.start.slice(3) + (b.mins || 50) > nowM);
    let h = `<h2>${new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</h2>`;
    if (!S.subjects.length) h += `<div class="card"><b>Welcome.</b><div class="muted">Add your subjects and exam dates in <b>Plan</b>, then tap <b>Generate schedule</b>. Everything works with no internet and no laptop.</div></div>`;
    else if (!mine.length) h += `<div class="card">Nothing scheduled today.<div class="muted">${S.blocks.some((b) => b.date > t) ? "Check the upcoming list below." : "Tap Generate schedule in Plan."}</div></div>`;
    else {
      h += `<div class="card"><div class="row"><div class="grow"><b>${done}/${mine.length}</b> blocks done</div>${next ? `<div class="muted">next ${esc(next.start)} ${esc(next.subject)}</div>` : ""}</div><div class="bar"><i style="width:${mine.length ? (100 * done / mine.length) : 0}%"></i></div></div>`;
      h += mine.map(blockHtml).join("");
    }
    const up = {}; S.blocks.filter((b) => b.date > t && !b.done).forEach((b) => (up[b.date] = (up[b.date] || []).concat(b)));
    const days = Object.keys(up).sort().slice(0, 4);
    if (days.length) { h += `<h2>Coming up</h2>`; days.forEach((d) => { h += `<div class="card"><b>${new Date(d + "T00:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</b><div class="muted">${up[d].map((b) => esc(b.subject) + (b.type === "review" ? " (review)" : "")).join(" · ")}</div></div>`; }); }
    el.innerHTML = h;
    el.querySelectorAll("input[data-b]").forEach((c) => c.addEventListener("change", () => { const b = S.blocks.find((x) => x.id === c.dataset.b); if (b) { b.done = c.checked; changed(); } }));
  }
  const blockHtml = (b) => `<label class="blk ${b.done ? "done" : ""}"><input type="checkbox" data-b="${esc(b.id)}" ${b.done ? "checked" : ""}><span class="time">${esc(b.start)}–${esc(b.end)}</span><span class="grow t">${esc(b.subject)}<span class="tag ${b.type}">${b.type}</span></span></label>`;

  // ------------------------------------------------------------------ PLAN
  function renderPlan() {
    const el = $("#tab-plan"), st = S.settings, dn = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    el.innerHTML = `
      <h2>Subjects</h2>
      ${S.subjects.map((s) => `<div class="card"><div class="row"><div class="grow"><b>${esc(s.name)}</b><div class="muted">exam ${esc(s.exam)} · difficulty ${s.difficulty}/5</div></div><button class="ghost small" data-del="${esc(s.id)}">Remove</button></div></div>`).join("") || `<div class="muted">No subjects yet.</div>`}
      <div class="card"><label>Subject name</label><input id="sn" placeholder="e.g. Thermodynamics (ME 221)">
        <div class="row"><div class="grow"><label>Exam date</label><input id="sd" type="date"></div><div class="grow"><label>Difficulty (1 easy – 5 hard)</label><select id="sf">${[1, 2, 3, 4, 5].map((n) => `<option ${n === 3 ? "selected" : ""}>${n}</option>`).join("")}</select></div></div>
        <div style="margin-top:12px"><button id="addsub">Add subject</button></div></div>
      <h2>How you like to study</h2>
      <div class="card">
        <div class="row"><div class="grow"><label>Hours per day</label><input id="hp" type="number" min="0.5" max="12" step="0.5" value="${st.hoursPerDay}"></div><div class="grow"><label>Start time</label><input id="stt" type="time" value="${esc(st.startTime)}"></div></div>
        <div class="row"><div class="grow"><label>Block length (min)</label><input id="bm" type="number" min="25" max="120" step="5" value="${st.blockMin}"></div><div class="grow"><label>Break (min)</label><input id="br" type="number" min="0" max="45" step="5" value="${st.breakMin}"></div></div>
        <label>Days off</label><div class="days">${dn.map((n, i) => `<label><input type="checkbox" data-off="${i}" ${st.daysOff.includes(i) ? "checked" : ""}>${n}</label>`).join("")}</div>
      </div>
      <div class="row" style="margin-top:12px"><button id="gen" class="grow">Generate schedule</button><button id="clr" class="ghost">Clear</button></div>
      <p class="muted">Finished blocks are kept. Only today and later are re-planned, so you can change your mind any time.</p>`;
    $("#addsub").onclick = () => {
      const name = $("#sn").value.trim(), exam = $("#sd").value;
      if (!name || !exam) return toast("Add a name and an exam date");
      S.subjects.push({ id: DSched.uid(), name, exam, difficulty: +$("#sf").value }); changed();
    };
    el.querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => { S.subjects = S.subjects.filter((s) => s.id !== b.dataset.del); S.blocks = S.blocks.filter((x) => x.subjectId !== b.dataset.del || x.done); changed(); }));
    const saveSettings = () => {
      S.settings = { hoursPerDay: +$("#hp").value || 3, startTime: $("#stt").value || "17:00", blockMin: +$("#bm").value || 50, breakMin: +$("#br").value || 0,
        daysOff: [...el.querySelectorAll("[data-off]")].filter((c) => c.checked).map((c) => +c.dataset.off), horizonDays: 60 }; persist();
    };
    el.querySelectorAll("#hp,#stt,#bm,#br,[data-off]").forEach((i) => i.addEventListener("change", saveSettings));
    $("#gen").onclick = () => {
      saveSettings();
      const t = todayIso(), keep = S.blocks.filter((b) => b.date < t || (b.date === t && b.done));
      S.blocks = DSched.generate(S.subjects, S.settings, t, keep);
      changed(); tab = "today"; document.querySelectorAll("nav button").forEach((x) => x.classList.toggle("on", x.dataset.tab === "today")); render(); toast(`${S.blocks.filter((b) => b.date >= t).length} blocks planned`);
    };
    $("#clr").onclick = () => { const t = todayIso(); S.blocks = S.blocks.filter((b) => b.date < t || b.done); changed(); toast("Future schedule cleared"); };
  }

  // ------------------------------------------------------------------ NOTES
  let editing = null;
  function renderNotes() {
    const el = $("#tab-notes");
    if (editing) {
      const n = S.notes.find((x) => x.id === editing) || {};
      el.innerHTML = `<h2>${n.title ? "Edit note" : "New note"}</h2><label>Title</label><input id="nt" value="${esc(n.title || "")}" placeholder="Title"><label>Note</label><textarea id="nb" placeholder="Write here...">${esc(n.body || "")}</textarea>
        <div class="row" style="margin-top:12px"><button id="ns" class="grow">Save</button><button id="nc" class="ghost">Back</button>${n.id ? `<button id="nd" class="ghost">Delete</button>` : ""}</div>`;
      const commit = () => {
        const title = $("#nt").value.trim(), body = $("#nb").value;
        if (!title && !body.trim()) return false;
        let note = S.notes.find((x) => x.id === editing);
        if (!note) { note = { id: editing }; S.notes.unshift(note); }
        Object.assign(note, { title: title || body.trim().slice(0, 40), body, ts: Date.now() }); changed(); return true;
      };
      $("#ns").onclick = () => { if (commit()) { editing = null; render(); toast("Saved on this phone"); } };
      $("#nc").onclick = () => { editing = null; render(); };
      if ($("#nd")) $("#nd").onclick = () => { if (confirm("Delete this note?")) { S.notes = S.notes.filter((x) => x.id !== editing); editing = null; changed(); } };
      return;
    }
    el.innerHTML = `<div class="row" style="margin-top:14px"><button id="nn" class="grow">+ New note</button></div>` +
      (S.notes.map((n) => `<div class="note" data-n="${esc(n.id)}"><div class="t">${esc(n.title)}</div><div class="muted">${esc((n.body || "").slice(0, 90))}</div></div>`).join("") || `<p class="muted">No notes yet. Notes sync to your laptop and become part of DEICIDE's memory.</p>`);
    $("#nn").onclick = () => { editing = DSched.uid(); render(); };
    el.querySelectorAll("[data-n]").forEach((d) => (d.onclick = () => { editing = d.dataset.n; render(); }));
  }

  // ------------------------------------------------------------------ CORE (pairing + status)
  function renderCore() {
    const el = $("#tab-core");
    const ago = sync.lastPong ? Math.round((Date.now() - sync.lastPong) / 60000) : null;
    el.innerHTML = `<h2>Connection</h2>
      <div class="card">${S.pair ? `<div class="row"><div class="grow"><b>${sync.online ? "● Connected to " + esc(S.coreName || "your laptop") : "○ Laptop not reachable"}</b>
        <div class="muted">${sync.online ? "Your schedule and notes are saved on the laptop automatically." : "Everything keeps working here. Changes are saved on this phone and sent the next time the laptop is on."}</div></div></div>
        <div class="muted" style="margin-top:8px">Synced to laptop: revision ${S.ackRev} of ${S.rev}${ago !== null ? " · last reply " + ago + " min ago" : ""}</div>
        <div class="row" style="margin-top:12px"><button id="sn2" class="grow">Sync now</button><button id="up" class="ghost">Unpair</button></div>`
        : `<b>Not paired with a laptop (optional)</b><div class="muted">The app already works fully on its own. To link it to DEICIDE: on the laptop open <b>AI Hub → Phone</b> and scan the QR code with your camera, or paste the pairing link below.</div>
        <label>Pairing link</label><input id="pl" placeholder="https://…#p=…"><div style="margin-top:10px"><button id="pb">Pair</button></div>`}</div>
      <h2>This phone</h2><div class="card"><label>Name shown on the laptop</label><input id="dn" value="${esc(S.deviceName)}"></div>
      <p class="muted">Messages are end-to-end encrypted. The mailbox (ntfy) only sees scrambled bytes.</p>
      <div id="ins" class="card" style="display:none"><b>Install it</b><div class="muted">Android: browser menu → Install app. iPhone: Share → Add to Home Screen.</div></div>`;
    $("#dn").onchange = (e) => { S.deviceName = e.target.value.trim().slice(0, 40) || "Phone"; persist(); if (S.pair) sendHello(); };
    if ($("#sn2")) $("#sn2").onclick = () => { sendHello(); sendPing(); sendState(true); toast("Syncing…"); };
    if ($("#up")) $("#up").onclick = () => { if (confirm("Unpair from the laptop? Your data stays on this phone.")) { S.pair = null; S.ackRev = 0; closeStream(); persist(); render(); } };
    if ($("#pb")) $("#pb").onclick = () => { if (applyPairing($("#pl").value)) { toast("Paired"); render(); } else toast("That link isn't valid"); };
    if (deferredInstall) { $("#ins").style.display = "block"; }
  }
  let deferredInstall = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferredInstall = e; });

  // ------------------------------------------------------------------ pairing + sync
  function applyPairing(text) {
    try {
      const m = String(text).match(/[#&]?p=([A-Za-z0-9_-]+)/); const raw = m ? m[1] : String(text).trim();
      const p = JSON.parse(new TextDecoder().decode(DCrypto.unb64u(raw)));
      if (!p || p.v !== 1 || !p.s || !p.t || !p.k || !/^https?:\/\//.test(p.s)) return false;
      S.pair = { s: p.s.replace(/\/$/, ""), t: p.t, k: p.k }; S.coreName = p.n || "laptop"; S.ackRev = 0; S.lastId = ""; persist();
      connect(); return true;
    } catch (e) { return false; }
  }
  async function publish(obj) {
    if (!S.pair) return false;
    try {
      for (const body of await DCrypto.buildMessages(S.pair.k, obj)) {
        const r = await fetch(`${S.pair.s}/${S.pair.t}`, { method: "POST", body });
        if (!r.ok) return false;
      }
      return true;
    } catch (e) { return false; }
  }
  const sendHello = () => publish({ f: "phone", t: "hello", d: S.deviceId, name: S.deviceName });
  function sendPing() { sync.lastPing = Date.now(); publish({ f: "phone", t: "ping", d: S.deviceId, name: S.deviceName }); setTimeout(() => { if (sync.lastPong < sync.lastPing) { sync.online = false; renderPill(); } }, 15000); }
  async function sendState(force) {
    if (!S.pair || sync.sending || (!force && S.ackRev >= S.rev)) return;
    if (!force && Date.now() - sync.lastSend < 8000) return scheduleSend();
    sync.sending = true; sync.lastSend = Date.now();
    const ok = await publish({ f: "phone", t: "state", d: S.deviceId, name: S.deviceName,
      state: { rev: S.rev, deviceName: S.deviceName, subjects: S.subjects, settings: S.settings, blocks: S.blocks, notes: S.notes, ts: Date.now() } });
    sync.sending = false; if (!ok) renderPill();
  }
  function scheduleSend() { if (!S.pair) return; clearTimeout(sync.sendTimer); sync.sendTimer = setTimeout(() => sendState(false), 6000); }
  function onCore(o) {
    if (o.t === "core_hello" || o.t === "pong") {
      sync.online = true; sync.lastPong = Date.now(); if (o.core) S.coreName = o.core;
      if (typeof o.ack_rev === "number") S.ackRev = o.ack_rev;
      persist(); if (S.rev > S.ackRev) sendState(false);
    } else if (o.t === "ack") { sync.online = true; sync.lastPong = Date.now(); S.ackRev = Math.max(S.ackRev, o.rev || 0); persist(); }
    renderPill(); if (tab === "core") renderCore();
  }
  function closeStream() { if (sync.es) { sync.es.close(); sync.es = null; } sync.online = false; }
  function connect() {
    if (!S.pair) return; closeStream();
    sync.asm = new DCrypto.Assembler(S.pair.k);
    try {
      sync.es = new EventSource(`${S.pair.s}/${S.pair.t}/sse?since=${encodeURIComponent(S.lastId || "12h")}`);
      sync.es.onmessage = async (e) => {
        let ev; try { ev = JSON.parse(e.data); } catch (x) { return; }
        if (ev.id) { S.lastId = ev.id; }
        if (ev.event !== "message") return;
        const o = await sync.asm.feed(ev.message);
        if (o && o.f === "core" && (!o.to || o.to === S.deviceId)) onCore(o);
      };
      sync.es.onerror = () => { sync.online = false; renderPill(); };
    } catch (e) {}
    sendHello(); sendPing();
  }

  // ------------------------------------------------------------------ boot
  if (location.hash.startsWith("#p=") && applyPairing(location.hash)) { history.replaceState(null, "", location.pathname + location.search); tab = "core"; document.querySelectorAll("nav button").forEach((x) => x.classList.toggle("on", x.dataset.tab === "core")); toast("Paired with " + (S.coreName || "your laptop")); }
  else if (S.pair) connect();
  document.addEventListener("visibilitychange", () => { if (!document.hidden && S.pair) { if (!sync.es || sync.es.readyState === 2) connect(); else sendPing(); sendState(false); } });
  window.addEventListener("online", () => { if (S.pair) { connect(); sendState(false); } });
  setInterval(() => { if (S.pair && !document.hidden) sendPing(); }, 10 * 60 * 1000);
  persist(); render();
  try { if (navigator.serviceWorker && navigator.serviceWorker.register) navigator.serviceWorker.register("sw.js").catch(() => {}); } catch (e) {}
})();
