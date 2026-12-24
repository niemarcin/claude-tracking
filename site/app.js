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
// span: najmniejszy zakres osi Y, żeby drobne wahania nie wyglądały na duże.
const PARAMETERS = [
  { key: "PM25", name: "PM2.5", unit: "µg/m³", span: 10, fromZero: true },
  { key: "PM10", name: "PM10", unit: "µg/m³", span: 10, fromZero: true },
  { key: "TEMPERATURE", name: "Temperatura", unit: "°C", span: 4 },
  { key: "PRESSURE", name: "Ciśnienie", unit: "hPa", span: 4 },
  { key: "HUMIDITY", name: "Wilgotność", unit: "%", span: 10 },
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

const number = (value) => value.toLocaleString("pl-PL", { maximumFractionDigits: 1 });
const withUnit = (value, { unit }) => `${number(value)}${unit === "%" ? "" : "\u00a0"}${unit}`;

const LEVEL_AXIS = {
  name: "Indeks jakości powietrza", left: 96, row: 28, stepped: true,
  ticks: LEVELS.map(([, name], value) => ({ value, name })),
  describe: (value) => LEVELS[value][1],
};

function numberAxis(parameter, values) {
  const high = Math.max(...values, parameter.fromZero ? parameter.span : -Infinity);
  const low = parameter.fromZero ? 0 : Math.min(...values, Math.ceil(high) - parameter.span);
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((s) => (high - low) / s <= 4) ?? 2000;
  const ticks = [];
  for (let value = Math.floor(low / step) * step; ; value += step) {
    ticks.push({ value, name: number(value) });
    if (value >= high) break;
  }
  return {
    name: parameter.name, left: 48, row: 96 / (ticks.length - 1), ticks,
    describe: (value) => withUnit(value, parameter),
  };
}

// data: [{ time, value }], gdzie value === null oznacza brak pomiaru
function drawChart(box, data, now, axis) {
  const width = box.clientWidth;
  const { left, row, ticks } = axis;
  const right = width - 10, top = 12;
  const bottom = top + row * (ticks.length - 1);
  const lowest = ticks[0].value, highest = ticks.at(-1).value;
  const start = now - 24 * HOUR;
  const x = (time) => left + ((time - start) / (24 * HOUR)) * (right - left);
  const y = (value) => bottom - ((value - lowest) / (highest - lowest)) * (bottom - top);
  const chart = svg("svg", {
    viewBox: `0 0 ${width} ${bottom + 32}`, height: bottom + 32, tabindex: 0, role: "img",
    "aria-label": `${axis.name}, ostatnie 24 godziny. Strzałki przełączają odczyty.`,
  });

  for (const { value, name } of ticks) {
    chart.append(
      svg("line", { class: "grid", x1: left, x2: right, y1: y(value), y2: y(value) }),
      svg("text", { x: 0, y: y(value) + 4 }, name),
    );
  }
  const step = width < 480 ? 6 : 3;
  const tick = new Date(start);
  tick.setMinutes(0, 0, 0);
  for (let i = 0; i < 26; i++, tick.setHours(tick.getHours() + 1)) {
    if (tick < start || tick > now || tick.getHours() % step) continue;
    chart.append(svg("text", { x: x(+tick), y: bottom + 26, "text-anchor": "middle" }, clock(tick)));
  }

  const points = data.filter((r) => r.value !== null);
  let path = "";
  data.forEach((r, i) => {
    if (r.value === null) return;
    const before = data[i - 1];
    const joined = before && before.value !== null && r.time - before.time <= MAX_GAP;
    if (!joined) path += `M${x(r.time)} ${y(r.value)}`;
    else if (axis.stepped) path += `H${x(r.time)}V${y(r.value)}`;
    else path += `L${x(r.time)} ${y(r.value)}`;
  });
  chart.append(svg("path", { class: "line", d: path }));
  for (const r of points) chart.append(svg("circle", { class: "dot", cx: x(r.time), cy: y(r.value), r: axis.stepped ? 5 : 3.5 }));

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
    tip.textContent = `${axis.describe(r.value)} · ${full(r.time)}`;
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

function addChart(parent, data, now, axis) {
  const box = html("div", "chart");
  parent.append(box);
  let drawnWidth = 0;
  new ResizeObserver(() => {
    if (box.clientWidth === drawnWidth) return;
    drawnWidth = box.clientWidth;
    drawChart(box, data, now, axis);
  }).observe(box);
}

function renderParameter(parent, parameter, readings, now) {
  const data = readings.map((r) => ({ time: r.time, value: r.values?.[parameter.key] ?? null }));
  const values = data.map((r) => r.value).filter((value) => value !== null);
  if (!values.length) return;
  const latest = data.at(-1).value;
  const norm = readings.at(-1).norms?.[parameter.key];
  const box = html("div");
  box.append(html("h3", "", parameter.name));
  box.append(html("p", "value", latest === null ? "Brak danych" : withUnit(latest, parameter)));
  if (norm) box.append(html("p", "muted", `${norm.percent}% normy WHO (${withUnit(norm.limit, parameter)})`));
  parent.append(box);
  addChart(box, data, now, numberAxis(parameter, values));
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
  if (latest) card.append(html("p", "muted", `Indeks jakości powietrza, pomiar: ${full(latest.measured ?? latest.time)}`));
  if (locker.error) card.append(html("p", "warning", `Ostatni odczyt nieudany: ${locker.error}`));
  if (latest && latest.level == null) {
    card.append(html("p", "warning", "InPost nie podaje teraz indeksu dla tego paczkomatu."));
  }
  if (!readings.length) return;

  const levels = readings.map((r) => ({ time: r.time, value: rank(r.level) < 0 ? null : rank(r.level) }));
  if (levels.some((r) => r.value !== null)) {
    card.append(html("h3", "", "Ostatnie 24 godziny"));
    addChart(card, levels, now, LEVEL_AXIS);
  }
  const grid = html("div", "parameters");
  card.append(grid);
  for (const parameter of PARAMETERS) renderParameter(grid, parameter, readings, now);

  const details = html("details");
  const table = html("table");
  const head = table.createTHead().insertRow();
  head.append(html("th", "", "Czas"), html("th", "", "Indeks"));
  for (const { name, unit } of PARAMETERS) head.append(html("th", "", `${name} [${unit}]`));
  const body = table.createTBody();
  for (const r of [...readings].reverse()) {
    const row = body.insertRow();
    row.append(html("td", "", full(r.time)), html("td", "", label(r.level)));
    for (const { key } of PARAMETERS) {
      const value = r.values?.[key];
      row.append(html("td", "", value == null ? "–" : number(value)));
    }
  }
  const scroll = html("div", "scroll");
  scroll.append(table);
  details.append(html("summary", "", "Pokaż odczyty w tabeli"), scroll);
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
