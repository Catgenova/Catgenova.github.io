// AH Vault finances: the owner's money page. Expenses are typed in by hand, either paid once on a date or every
// month on a day of the month (a subscription: its charges are tallied here, from its first day to today or its
// last day; a day the month doesn't have, the 31st in April, falls on the month's last). Income is the game's own
// record of purchases (worker.js, financesRoute; the game's docs/IAP.md), with no player in it; test purchases are
// listed and left out of the sums. Dollars throughout. Only the owner can open the page.
(function () {
  "use strict";
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`; // m: 1 to 12
  const daysIn = (y, m) => new Date(y, m, 0).getDate();
  const todayISO = () => { const d = new Date(); return iso(d.getFullYear(), d.getMonth() + 1, d.getDate()); };

  // Every charge of the expenses up to and including `upto` (yyyy-mm-dd), oldest first: { date, id, name, category, amount, repeat }.
  function charges(expenses, upto) {
    const out = [];
    for (const e of expenses || []) {
      if (!(e.amount > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(e.date || "")) continue;
      const one = (date) => out.push({ date, id: e.id, name: e.name, category: e.category || "", amount: e.amount, repeat: e.repeat });
      if (e.repeat !== "monthly") { if (e.date <= upto) one(e.date); continue; }
      const last = e.end && e.end < upto ? e.end : upto;
      let y = Number(e.date.slice(0, 4)), m = Number(e.date.slice(5, 7));
      for (let guard = 0; guard < 1200; guard++) {
        const date = iso(y, m, Math.min(Math.max(1, e.day || 1), daysIn(y, m)));
        if (date > last) break;
        if (date >= e.date) one(date);
        if (++m > 12) { m = 1; y++; }
      }
    }
    return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  // A subscription's next charge after `today`, or "" once it has ended.
  function nextCharge(e, today) {
    if (e.repeat !== "monthly") return "";
    let y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
    for (let i = 0; i < 3; i++) {
      const date = iso(y, m, Math.min(Math.max(1, e.day || 1), daysIn(y, m)));
      if (date > today && date >= e.date) return e.end && date > e.end ? "" : date;
      if (++m > 12) { m = 1; y++; }
    }
    return "";
  }

  // Income by the purchases' own prices: a purchase without one is counted, and adds nothing.
  const dollars = (p) => (p.price_micros ? Number(p.price_micros) / 1e6 : 0);

  // The Shop's packages, as the game has them: the Limited tab's free packs (the game's Rules/Summon/LimitedPacks.cs)
  // and the diamond packs for cash (DiamondPacks.cs: a proposal, none on sale; a pack's price lives in the store, so
  // the one shown is the latest a purchase recorded). Change a pack there and here together.
  const LIMITED = [
    { id: "beginner", name: "Beginner Pack", limit: 1, has: "1,000 energy, 20 rare scrolls, 1 temporal scroll" },
    { id: "intermediate", name: "Intermediate Pack", limit: 1, has: "50 rare scrolls, 1 temporal scroll" },
    { id: "advanced", name: "Advanced Pack", limit: 1, has: "100 rare scrolls, 5 × 10★ dumplings" },
    { id: "lightdark1", name: "Light & Dark I", limit: 3, has: "3 temporal scrolls" },
    { id: "lightdark2", name: "Light & Dark II", limit: 3, has: "5 temporal scrolls" },
    { id: "lightdark3", name: "Light & Dark III", limit: 1, has: "10 temporal scrolls" }];
  const DIAMOND = [
    { id: "diamonds_500", name: "Pouch of Diamonds", has: "500 diamonds" },
    { id: "diamonds_1200", name: "Purse of Diamonds", has: "1,200 diamonds" },
    { id: "diamonds_2600", name: "Casket of Diamonds", has: "2,600 diamonds" },
    { id: "diamonds_7000", name: "Chest of Diamonds", has: "7,000 diamonds" },
    { id: "diamonds_15000", name: "Hoard of Diamonds", has: "15,000 diamonds" }];
  // One row per package: its price, how many were sold (test purchases apart) and what they brought in.
  function packages(purchases, limited) {
    const rows = LIMITED.map((p) => { const t = (limited || []).find((x) => x.id === p.id) || {};
      return { kind: "limited", id: p.id, name: p.name, has: p.has, limit: p.limit, price: 0, sold: Number(t.taken) || 0, players: Number(t.players) || 0, tests: 0, income: 0 }; });
    (limited || []).filter((t) => !LIMITED.some((p) => p.id === t.id)).forEach((t) => rows.push({ kind: "limited", id: t.id, name: t.id, has: "", limit: 0, price: 0, sold: Number(t.taken) || 0, players: Number(t.players) || 0, tests: 0, income: 0 }));
    const cash = DIAMOND.map((p) => ({ kind: "cash", id: p.id, name: p.name, has: p.has, price: null, sold: 0, tests: 0, income: 0 }));
    [...purchases].reverse().forEach((b) => {   // oldest first, so the price left standing is the latest
      let r = cash.find((x) => x.id === b.product);
      if (!r) cash.push(r = { kind: "cash", id: b.product, name: b.product, has: b.diamonds ? Number(b.diamonds).toLocaleString() + " diamonds" : "", price: null, sold: 0, tests: 0, income: 0 });
      if (b.price_micros) r.price = dollars(b);
      if (b.test) r.tests++; else { r.sold++; r.income += dollars(b); }
    });
    return rows.concat(cash);
  }

  if (typeof module !== "undefined" && module.exports) { module.exports = { charges, nextCharge, packages }; return; }

  let V, root = null, expenses = [], purchases = [], limited = [], players = 0, incomeError = "", editing = null, months = 12, dayTyped = false;
  const esc = (s) => String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const money = (n) => (n < 0 ? "−" : "") + "$" + Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dayName = (d) => new Date(d + "T12:00:00").toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" });
  const monthName = (ym) => new Date(ym + "-15T12:00:00").toLocaleDateString([], { year: "numeric", month: "short" });
  const nth = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");

  async function mount(el) {
    unmount();
    V = window.Vault;
    root = el;
    document.body.classList.add("wide");
    root.innerHTML = `<p class="muted center pad"><span class="spinner"></span> Loading the finances…</p>`;
    try { expenses = (await V.api("/api/finances")).expenses || []; } catch (e) {
      if (root) root.innerHTML = `<div class="panel center pad">${esc(e.message)}</div>`;
      return;
    }
    if (!root) return;
    root.onclick = onClick; root.onchange = onChange;
    draw();
    V.api("/api/finances/income").then((r) => { purchases = r.purchases || []; limited = r.limited || []; players = Number(r.players) || 0; incomeError = r.error || ""; if (root) draw(); })
      .catch((e) => { incomeError = e.message; if (root) draw(); });
  }
  function unmount() { root = null; editing = null; }

  function draw() {
    const today = todayISO(), ym = today.slice(0, 7), year = today.slice(0, 4);
    const paid = charges(expenses, today);
    const real = purchases.filter((p) => !p.test);
    const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);
    const spent = (pre) => sum(paid.filter((c) => c.date.startsWith(pre)), (c) => c.amount);
    const earned = (pre) => sum(real.filter((p) => String(p.at).startsWith(pre)), dollars);
    const subs = expenses.filter((e) => e.repeat === "monthly" && nextCharge(e, today));
    const perMonth = sum(subs, (e) => e.amount);
    const tile = (label, n, note, cls) => `<div class="fi-tile"><span>${label}</span><b class="${cls || ""}">${money(n)}</b><small>${note || ""}</small></div>`;
    const net = (n) => (n < 0 ? "fi-neg" : n > 0 ? "fi-pos" : "");
    const list = [];
    for (let i = 0, y = Number(year), m = Number(today.slice(5, 7)); i < months; i++) { list.push(`${y}-${pad(m)}`); if (--m < 1) { m = 12; y--; } }
    const unpriced = real.filter((p) => !p.price_micros).length;
    // The standing categories are offered even before anything is filed under them.
    const cats = [...new Set(["Marketing", "Testing", ...expenses.map((e) => e.category).filter(Boolean)])].sort();
    const packs = packages(purchases, limited);
    const packRow = (p) => `<tr><td><b>${esc(p.name)}</b>${p.kind === "limited" && p.limit ? ` <span class="muted small">${p.limit} a player</span>` : ""}<div class="muted small">${esc(p.has)}</div></td>
      <td>${p.kind === "limited" ? "Free" : p.price ? money(p.price) : `<span class="muted">not set</span>`}</td>
      <td>${p.sold.toLocaleString()}${p.kind === "limited" ? `<div class="muted small">${p.players.toLocaleString()} of ${players.toLocaleString()} players</div>` : p.tests ? `<div class="muted small">+ ${p.tests} test</div>` : ""}</td>
      <td>${p.kind === "limited" ? "–" : money(p.income)}</td></tr>`;
    const byCat = {};
    paid.filter((c) => c.date.startsWith(year)).forEach((c) => { byCat[c.category || "Uncategorised"] = (byCat[c.category || "Uncategorised"] || 0) + c.amount; });

    root.innerHTML = `<div class="md fi">
      <div class="ab-bar"><span class="crumbs"><h1>Finances</h1></span><span class="spacer"></span>
        <span class="count">AH Summoners · US dollars · only you can see this page</span></div>
      <div class="fi-tiles">
        ${tile("Income, " + monthName(ym), earned(ym), `${real.filter((p) => String(p.at).startsWith(ym)).length} purchases`)}
        ${tile("Expenses, " + monthName(ym), spent(ym), `${paid.filter((c) => c.date.startsWith(ym)).length} charges so far`)}
        ${tile("Net, " + monthName(ym), earned(ym) - spent(ym), "", net(earned(ym) - spent(ym)))}
        ${tile("Net, " + year, earned(year) - spent(year), `${money(earned(year))} in · ${money(spent(year))} out`, net(earned(year) - spent(year)))}
        ${tile("Subscriptions", perMonth, `${subs.length} running · ${money(perMonth * 12)} a year`)}
      </div>
      <div class="md-cols fi-cols">
        <div>
          <div class="panel lo-panel"><h2>Expenses <span class="spacer"></span><button class="primary" data-act="new">Add an expense</button></h2>
            ${editing ? form(cats) : ""}
            <h3>Subscriptions <span class="muted small">charged every month on their day</span></h3>
            ${table(expenses.filter((e) => e.repeat === "monthly").sort((a, b) => a.day - b.day), today, paid, true)}
            <h3>One-time</h3>
            ${table(expenses.filter((e) => e.repeat !== "monthly").sort((a, b) => (a.date < b.date ? 1 : -1)), today, paid, false)}
          </div>
          <div class="panel lo-panel fi-packs"><h2>Packages <span class="muted small">each one's price and sales</span></h2>
            <h3>Limited <span class="muted small">the Shop's Limited tab: free, a set number of times each</span></h3>
            <table class="lo-table"><tr><th>Package</th><th>Price</th><th>Taken</th><th>Income</th></tr>${packs.filter((p) => p.kind === "limited").map(packRow).join("")}</table>
            <h3>Diamond packs <span class="muted small">for cash: proposed, not on sale yet; a price shows once a purchase records one</span></h3>
            <table class="lo-table"><tr><th>Package</th><th>Price</th><th>Sold</th><th>Income</th></tr>${packs.filter((p) => p.kind === "cash").map(packRow).join("")}</table>
          </div>
          <div class="panel lo-panel"><h2>Income <span class="muted small">the game's purchases, as they happen</span></h2>
            ${incomeError ? `<p class="muted">Couldn't read the game's purchases: ${esc(incomeError)}</p>` : ""}
            ${unpriced ? `<p class="muted small">${unpriced} purchase${unpriced === 1 ? " has" : "s have"} no price recorded and add${unpriced === 1 ? "s" : ""} nothing to the sums.</p>` : ""}
            ${purchases.length ? `<table class="lo-table"><tr><th>When</th><th>Product</th><th>Paid</th><th></th></tr>
              ${purchases.slice(0, 200).map((p) => `<tr><td>${esc(new Date(p.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }))}</td>
                <td>${esc(p.product)}</td><td>${p.price_micros ? money(dollars(p)) + (p.currency && p.currency !== "USD" ? " " + esc(p.currency) : "") : "–"}</td>
                <td>${p.test ? `<span class="chip">test</span>` : ""}</td></tr>`).join("")}</table>`
              : incomeError ? "" : `<p class="muted">No purchases yet. Cash orders are switched off in the game for now.</p>`}
          </div>
        </div>
        <aside class="md-side">
          <div class="panel lo-panel"><h2>By month</h2>
            <table class="lo-table fi-months"><tr><th>Month</th><th>In</th><th>Out</th><th>Net</th></tr>
              ${list.map((m) => { const i = earned(m), o = spent(m); return `<tr><td>${monthName(m)}</td><td>${money(i)}</td><td>${money(o)}</td><td class="${net(i - o)}">${money(i - o)}</td></tr>`; }).join("")}</table>
            ${months < 36 ? `<button class="link" data-act="more">Show more months</button>` : ""}</div>
          <div class="panel lo-panel"><h2>${year} by category</h2>
            ${Object.keys(byCat).length ? `<table class="lo-table">${Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${money(v)}</td></tr>`).join("")}</table>`
              : `<p class="muted">Nothing paid this year yet.</p>`}</div>
        </aside>
      </div></div>`;
    if (editing) syncForm();
  }

  function table(rows, today, paid, monthly) {
    if (!rows.length) return `<p class="muted">${monthly ? "No subscriptions yet." : "No one-time expenses yet."}</p>`;
    const total = (e) => paid.filter((c) => c.id === e.id).reduce((t, c) => t + c.amount, 0);
    return `<table class="lo-table fi-exp"><tr><th>Name</th><th>Amount</th><th>${monthly ? "Charged" : "Paid on"}</th>${monthly ? "<th>Next</th><th>Paid so far</th>" : ""}<th></th></tr>
      ${rows.map((e) => {
        const next = monthly ? nextCharge(e, today) : "";
        return `<tr class="${monthly && !next ? "fi-ended" : !monthly && e.date > today ? "fi-ended" : ""}"><td><b>${esc(e.name)}</b>${e.category ? ` <span class="chip">${esc(e.category)}</span>` : ""}
          ${e.note ? `<div class="muted small">${esc(e.note)}</div>` : ""}</td><td>${money(e.amount)}${monthly ? "<span class=\"muted small\"> /mo</span>" : ""}</td>
          <td>${monthly ? `the ${nth(e.day)} <span class="muted small">since ${esc(dayName(e.date))}${e.end ? ", until " + esc(dayName(e.end)) : ""}</span>` : esc(dayName(e.date)) + (e.date > today ? ` <span class="muted small">(not yet)</span>` : "")}</td>
          ${monthly ? `<td>${next ? esc(dayName(next)) : `<span class="muted">ended</span>`}</td><td>${money(total(e))}</td>` : ""}
          <td class="fi-acts"><button class="link" data-act="edit" data-id="${esc(e.id)}">Edit</button> <button class="link" data-act="remove" data-id="${esc(e.id)}">Remove</button></td></tr>`;
      }).join("")}</table>`;
  }

  function form(cats) {
    const e = editing;
    return `<form class="fi-form" id="fiform" onsubmit="return false">
      <div class="lo-row"><label class="md-check"><input type="radio" name="firepeat" value="once"${e.repeat !== "monthly" ? " checked" : ""}> One time</label>
        <label class="md-check"><input type="radio" name="firepeat" value="monthly"${e.repeat === "monthly" ? " checked" : ""}> Every month (a subscription)</label></div>
      <div class="fi-grid">
        <label>Name <input id="finame" maxlength="120" value="${esc(e.name)}" placeholder="Fly.io, PixelLab, an artist's invoice…"></label>
        <label>Amount (US$) <input id="fiamount" type="number" min="0.01" step="0.01" value="${e.amount || ""}" placeholder="0.00"></label>
        <label>Category <input id="ficat" maxlength="60" list="ficats" value="${esc(e.category)}" placeholder="Servers, Art, Tools…"><datalist id="ficats">${cats.map((c) => `<option value="${esc(c)}">`).join("")}</datalist></label>
        <label><span id="fidatelabel">Paid on</span> <input id="fidate" type="date" value="${esc(e.date)}"></label>
        <label class="fi-monthly">Day of the month <input id="fiday" type="number" min="1" max="31" step="1" value="${e.day || ""}"></label>
        <label class="fi-monthly">Last day <span class="muted small">(empty: still running)</span> <input id="fiend" type="date" value="${esc(e.end || "")}"></label>
        <label class="fi-wide">Note <input id="finote" maxlength="500" value="${esc(e.note)}"></label>
      </div>
      <div class="lo-row"><button class="primary" data-act="save">${e.id ? "Save" : "Add"}</button> <button data-act="cancel">Cancel</button>
        <span class="muted small fi-monthly">A subscription is tallied by itself on its day each month, from its first charge.</span></div></form>`;
  }

  // The subscription's fields show only for one; its day of the month follows the first date until one is typed.
  function syncForm() {
    const monthly = !!root.querySelector('input[name="firepeat"][value="monthly"]:checked');
    root.querySelectorAll(".fi-monthly").forEach((el) => { el.hidden = !monthly; });
    root.querySelector("#fidatelabel").textContent = monthly ? "First charged from" : "Paid on";
    const day = root.querySelector("#fiday"), date = root.querySelector("#fidate").value;
    if (monthly && !dayTyped && date) day.value = Number(date.slice(8, 10));
  }
  function onChange(ev) {
    if (!editing || !ev.target.closest("#fiform")) return;
    if (ev.target.id === "fiday") dayTyped = true;
    syncForm();
  }

  async function onClick(ev) {
    const b = ev.target.closest("[data-act]");
    if (!b) return;
    const act = b.dataset.act, id = b.dataset.id;
    if (act === "more") { months += 12; return draw(); }
    if (act === "new") { editing = { id: "", repeat: "once", name: "", amount: 0, category: "", date: todayISO(), day: 0, end: "", note: "" }; dayTyped = false; return draw(); }
    if (act === "cancel") { editing = null; return draw(); }
    if (act === "edit") { const e = expenses.find((x) => x.id === id); if (e) { editing = { ...e }; dayTyped = e.repeat === "monthly"; draw(); root.querySelector("#fiform").scrollIntoView({ block: "center" }); } return; }
    try {
      if (act === "remove") {
        const e = expenses.find((x) => x.id === id);
        if (!e || !(await V.confirmBox({ title: `Remove "${e.name}"?`, body: e.repeat === "monthly" ? "Every charge it has tallied goes with it. To stop a subscription and keep what was paid, edit it and give it a last day instead." : "It leaves the sums.", ok: "Remove" }))) return;
        await V.api("/api/finances/" + encodeURIComponent(id), { method: "DELETE" });
        expenses = expenses.filter((x) => x.id !== id);
        if (editing && editing.id === id) editing = null;
        return draw();
      }
      if (act === "save") {
        const val = (s) => root.querySelector(s).value;
        const monthly = !!root.querySelector('input[name="firepeat"][value="monthly"]:checked');
        const body = { repeat: monthly ? "monthly" : "once", name: val("#finame"), amount: Number(val("#fiamount")), category: val("#ficat"), date: val("#fidate"),
          day: monthly ? Number(val("#fiday")) : 0, end: monthly ? val("#fiend") : "", note: val("#finote") };
        b.disabled = true;
        const r = editing.id ? await V.api("/api/finances/" + encodeURIComponent(editing.id), { method: "PUT", json: body }) : await V.api("/api/finances", { method: "POST", json: body });
        expenses = editing.id ? expenses.map((x) => (x.id === r.expense.id ? r.expense : x)) : [...expenses, r.expense];
        editing = null;
        V.toast("Saved.");
        return draw();
      }
    } catch (e) { b.disabled = false; V.toast(e.message, true); }
  }

  window.Finances = { mount, unmount, charges, nextCharge, packages };
})();
