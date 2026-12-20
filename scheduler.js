/* Study-schedule generator. Pure function, runs fully offline on the phone.
   Idea: every day, hand out study blocks to the subject that needs them most, where "need" grows with
   difficulty and as the exam gets closer, drops after you already studied it today, and rises again when it
   has been a couple of days (spaced repetition). Short review blocks follow a study day; the day before an
   exam is review-only; nothing is booked for a subject on or after its exam day. */
(function (root) {
  "use strict";
  const DAY = 86400000;
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const mins = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
  const hhmm = (t) => `${pad(Math.floor(t / 60) % 24)}:${pad(t % 60)}`;
  const uid = () => Math.random().toString(36).slice(2, 10);

  const DEFAULTS = { hoursPerDay: 3, startTime: "17:00", blockMin: 50, breakMin: 10, daysOff: [], horizonDays: 60 };

  function generate(subjects, settings, todayIso, keepBlocks) {
    const S = Object.assign({}, DEFAULTS, settings || {});
    const today = parse(todayIso);
    const subs = (subjects || []).filter((s) => s.name && s.exam && parse(s.exam) > today);
    const blocks = (keepBlocks || []).slice();
    if (!subs.length) return blocks;
    const lastExam = Math.max(...subs.map((s) => +parse(s.exam)));
    const endDay = Math.min(lastExam - DAY, +today + S.horizonDays * DAY);
    const lastStudy = {}, lastReview = {}, load = {};
    for (const b of blocks) if (b.done && b.date < todayIso) { (b.type === "review" ? lastReview : lastStudy)[b.subjectId] = Math.max((b.type === "review" ? lastReview : lastStudy)[b.subjectId] || 0, +parse(b.date)); }
    for (let t = +today; t <= endDay; t += DAY) {
      const day = new Date(t); if (S.daysOff.includes(day.getDay())) continue;
      let left = Math.round(S.hoursPerDay * 60), clock = mins(S.startTime);
      const doneToday = blocks.filter((b) => b.date === iso(day)).reduce((a, b) => a + (b.mins || S.blockMin), 0);
      left -= doneToday; if (left < 25) continue;
      const usedToday = {}; let firstOfDay = true;
      while (left >= 25) {
        let best = null, bestScore = -1;
        const active = subs.filter((s) => Math.round((+parse(s.exam) - t) / DAY) >= 1).length;
        const cap = active <= 1 ? 99 : (active === 2 ? 3 : 2);          // keep a day varied instead of one subject all evening
        for (const s of subs) {
          const daysLeft = Math.round((+parse(s.exam) - t) / DAY);
          if (daysLeft < 1 || (usedToday[s.id] || 0) >= (daysLeft <= 1 ? Math.min(cap, 2) : cap)) continue;
          const diff = Math.max(1, Math.min(5, +s.difficulty || 3));
          let score = diff * (1 + 8 / daysLeft);
          const since = lastStudy[s.id] ? Math.round((t - lastStudy[s.id]) / DAY) : 9;
          if (since >= 2) score *= 1.25;
          score /= 1 + 0.9 * (usedToday[s.id] || 0) + 0.15 * (load[s.id] || 0) / 10;
          if (score > bestScore) { bestScore = score; best = { s, daysLeft, since }; }
        }
        if (!best) break;
        const { s, daysLeft, since } = best;
        const reviewDue = lastStudy[s.id] && (!lastReview[s.id] || lastReview[s.id] < lastStudy[s.id]) && since >= 1;
        const isReview = daysLeft <= 1 || (reviewDue && firstOfDay);
        let len = isReview ? Math.max(25, Math.round(S.blockMin / 2)) : S.blockMin;
        if (len > left) len = left;
        if (len < 25) break;
        blocks.push({ id: uid(), date: iso(day), start: hhmm(clock), end: hhmm(clock + len), mins: len, subjectId: s.id, subject: s.name, type: isReview ? "review" : "study", done: false });
        (isReview ? lastReview : lastStudy)[s.id] = t;
        usedToday[s.id] = (usedToday[s.id] || 0) + 1; load[s.id] = (load[s.id] || 0) + len;
        clock += len + S.breakMin; left -= len; firstOfDay = false;
      }
    }
    return blocks.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  }
  const api = { generate, iso, parse, DEFAULTS, uid };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.DSched = api;
})(typeof self !== "undefined" ? self : globalThis);
