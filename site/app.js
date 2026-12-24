"use strict";

// Kolejność od najgorszego do najlepszego wyznacza oś Y wykresu.
const LEVELS = [
  ["VERY_BAD", "Bardzo zła"],
  ["BAD", "Zła"],
  ["SATISFACTORY", "Dostateczna"],
  ["MODERATE", "Umiarkowana"],
  ["GOOD", "Dobra"],
  ["VERY_GOOD", "Bardzo dobra"],
];
const HOUR = 3600e3;
const MAX_GAP = 3 * HOUR; // dłuższa przerwa między odczytami przerywa linię
const rank = (level) => LEVELS.findIndex(([key]) => key === level);
const label = (level) => (level == null ? "Brak danych" : LEVELS[rank(level)]?.[1] ?? level);
const format = (time, options) => new Date(time).toLocaleString("pl-PL", options);
const clock = (time) => format(time, { hour: "2-digit", minute: "2-digit" });
const full = (time) => format(time, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function html(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function svg(tag, attributes, text) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (text != null) node.textContent = text;
  return node;
}

function drawChart(box, readings, now) {
  const width = box.clientWidth;
  const left = 96, right = width - 10, top = 12, row = 28;
  const bottom = top + row * (LEVELS.length - 1);
  const start = now - 24 * HOUR;
  const x = (time) => left + ((time - start) / (24 * HOUR)) * (right - left);
  const y = (level) => bottom - rank(level) * row;
  const chart = svg("svg", {
    viewBox: `0 0 ${width} ${bottom + 32}`, height: bottom + 32, tabindex: 0, role: "img",
    "aria-label": "Indeks jakości powietrza z ostatnich 24 godzin. Strzałki przełączają odczyty.",
  });

  for (const [key, name] of LEVELS) {
    chart.append(
      svg("line", { class: "grid", x1: left, x2: right, y1: y(key), y2: y(key) }),
      svg("text", { x: 0, y: y(key) + 4 }, name),
    );
  }
  const step = width < 480 ? 6 : 3;
  const tick = new Date(start);
  tick.setMinutes(0, 0, 0);
  for (let i = 0; i < 26; i++, tick.setHours(tick.getHours() + 1)) {
    if (tick < start || tick > now || tick.getHours() % step) continue;
    chart.append(svg("text", { x: x(+tick), y: bottom + 26, "text-anchor": "middle" }, clock(tick)));
  }

  const points = readings.filter((r) => rank(r.level) >= 0);
  let path = "";
  readings.forEach((r, i) => {
    if (rank(r.level) < 0) return;
    const before = readings[i - 1];
    const joined = before && rank(before.level) >= 0 && r.time - before.time <= MAX_GAP;
    path += joined ? `H${x(r.time)}V${y(r.level)}` : `M${x(r.time)} ${y(r.level)}`;
  });
  chart.append(svg("path", { class: "line", d: path }));
  for (const r of points) chart.append(svg("circle", { class: "dot", cx: x(r.time), cy: y(r.level), r: 5 }));

  const cross = svg("line", { class: "cross", y1: top, y2: bottom, visibility: "hidden" });
  const tip = html("div", "tip");
  tip.hidden = true;
  chart.append(cross);
  let selected = points.length - 1;
  const show = (index) => {
    selected = Math.max(0, Math.min(points.length - 1, index));
    const r = points[selected];
    cross.setAttribute("x1", x(r.time));
    cross.setAttribute("x2", x(r.time));
    cross.setAttribute("visibility", "visible");
    tip.textContent = `${label(r.level)} · ${full(r.time)}`;
    tip.hidden = false;
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(half, Math.min(width - half, x(r.time)))}px`;
  };
  const hide = () => {
    tip.hidden = true;
    cross.setAttribute("visibility", "hidden");
  };
  if (points.length) {
    chart.addEventListener("pointermove", (event) => {
      const pointer = event.clientX - chart.getBoundingClientRect().left;
      const distance = (r) => Math.abs(x(r.time) - pointer);
      show(points.reduce((best, r, i) => (distance(r) < distance(points[best]) ? i : best), 0));
    });
    chart.addEventListener("pointerleave", hide);
    chart.addEventListener("focus", () => show(selected));
    chart.addEventListener("blur", hide);
    chart.addEventListener("keydown", (event) => {
      const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!move) return;
      event.preventDefault();
      show(selected + move);
    });
  }
  box.replaceChildren(chart, tip);
}

function renderLocker(locker, now) {
  const readings = locker.readings
    .map((r) => ({ ...r, time: Date.parse(r.time) }))
    .filter((r) => r.time >= now - 24 * HOUR);
  const latest = readings.at(-1);
  const card = html("section", "card");
  document.getElementById("lockers").append(card);
  card.append(html("h2", "", locker.id));
  if (locker.address) card.append(html("p", "muted", locker.address));
  card.append(html("p", "level", latest ? label(latest.level) : "Brak odczytów"));
  if (latest) card.append(html("p", "muted", `Indeks jakości powietrza, odczyt: ${full(latest.time)}`));
  if (locker.error) card.append(html("p", "warning", `Ostatni odczyt nieudany: ${locker.error}`));
  if (latest && latest.level == null) {
    card.append(html("p", "warning", "InPost nie podaje teraz indeksu dla tego paczkomatu."));
  }
  if (!readings.some((r) => rank(r.level) >= 0)) return;

  card.append(html("h3", "", "Ostatnie 24 godziny"));
  const box = html("div", "chart");
  card.append(box);
  let drawnWidth = 0;
  new ResizeObserver(() => {
    if (box.clientWidth === drawnWidth) return;
    drawnWidth = box.clientWidth;
    drawChart(box, readings, now);
  }).observe(box);

  const details = html("details");
  const table = html("table");
  const head = table.createTHead().insertRow();
  head.append(html("th", "", "Czas"), html("th", "", "Jakość powietrza"));
  const body = table.createTBody();
  for (const r of [...readings].reverse()) {
    body.insertRow().append(html("td", "", full(r.time)), html("td", "", label(r.level)));
  }
  details.append(html("summary", "", "Pokaż odczyty w tabeli"), table);
  card.append(details);
}

async function main() {
  const updated = document.getElementById("updated");
  try {
    const response = await fetch("data.json", { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const now = Date.now();
    const time = Date.parse(data.updated_at);
    updated.textContent = `Ostatnia aktualizacja: ${full(time)}`;
    if (now - time > MAX_GAP) updated.textContent += ". Dane są nieaktualne.";
    for (const locker of data.lockers) renderLocker(locker, now);
  } catch (error) {
    updated.textContent = `Nie udało się wczytać danych (${error.message}).`;
  }
}

main();
