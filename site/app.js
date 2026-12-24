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
const MAX_SELECTED = 8; // tyle rozróżnialnych kolorów ma paleta w style.css
const STORAGE_KEY = "selected-lockers";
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

// series: [{ id, slot, data: [{ time, value }] }], gdzie value === null oznacza brak pomiaru
function drawChart(box, series, now, axis) {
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
    "aria-label": `${axis.name}, ostatnie 24 godziny: ${series.map((s) => s.id).join(", ")}. Strzałki przełączają odczyty.`,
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

  series.forEach(({ slot, data }, index) => {
    // Indeks ma tylko kilka poziomów, więc równe linie rozsuwamy, żeby się nie zakrywały.
    const offset = axis.stepped ? (index - (series.length - 1) / 2) * 3 : 0;
    const lineY = (value) => y(value) + offset;
    const group = svg("g", { class: `slot-${slot}` });
    let path = "";
    data.forEach((r, i) => {
      if (r.value === null) return;
      const before = data[i - 1];
      const joined = before && before.value !== null && r.time - before.time <= MAX_GAP;
      if (!joined) path += `M${x(r.time)} ${lineY(r.value)}`;
      else if (axis.stepped) path += `H${x(r.time)}V${lineY(r.value)}`;
      else path += `L${x(r.time)} ${lineY(r.value)}`;
    });
    group.append(svg("path", { class: "line", d: path }));
    for (const r of data) {
      if (r.value !== null) group.append(svg("circle", { class: "dot", cx: x(r.time), cy: lineY(r.value), r: 3.5 }));
    }
    chart.append(group);
  });

  const times = [...new Set(series.flatMap((s) => s.data.filter((r) => r.value !== null).map((r) => r.time)))]
    .sort((a, b) => a - b);
  const cross = svg("line", { class: "cross", y1: top, y2: bottom, visibility: "hidden" });
  const tip = html("div", "tip");
  tip.hidden = true;
  chart.append(cross);
  let selected = times.length - 1;
  const show = (index) => {
    selected = Math.max(0, Math.min(times.length - 1, index));
    const time = times[selected];
    cross.setAttribute("x1", x(time));
    cross.setAttribute("x2", x(time));
    cross.setAttribute("visibility", "visible");
    tip.replaceChildren(html("div", "", full(time)));
    for (const { id, slot, data } of series) {
      const value = data.find((r) => r.time === time)?.value ?? null;
      const line = html("div");
      line.append(html("span", `key slot-${slot}`), html("b", "", value === null ? "Brak danych" : axis.describe(value)), ` ${id}`);
      tip.append(line);
    }
    tip.hidden = false;
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(half, Math.min(width - half, x(time)))}px`;
  };
  const hide = () => {
    tip.hidden = true;
    cross.setAttribute("visibility", "hidden");
  };
  chart.addEventListener("pointermove", (event) => {
    const pointer = event.clientX - chart.getBoundingClientRect().left;
    const distance = (time) => Math.abs(x(time) - pointer);
    show(times.reduce((best, time, i) => (distance(time) < distance(times[best]) ? i : best), 0));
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
  box.replaceChildren(chart, tip);
}

// Karta jednego parametru: legenda z bieżącymi wartościami i wspólny wykres.
function renderChart(parent, title, lockers, now, { pick, makeAxis, note }) {
  const series = lockers.map((locker) => ({
    id: locker.id, slot: locker.slot,
    data: locker.readings.map((r) => ({ time: r.time, value: pick(r) })),
  }));
  const values = series.flatMap((s) => s.data.map((r) => r.value)).filter((value) => value !== null);
  if (!values.length) return;
  const axis = makeAxis(values);
  const card = html("section", "card");
  card.append(html("h2", "", title));
  const legend = html("ul", "legend");
  lockers.forEach((locker, i) => {
    const value = series[i].data.at(-1)?.value ?? null;
    const item = html("li");
    item.append(
      html("span", `key slot-${locker.slot}`), `${locker.id} `,
      html("b", "", value === null ? "Brak danych" : axis.describe(value)),
    );
    const extra = value === null ? null : note?.(locker.readings.at(-1));
    if (extra) item.append(html("span", "muted", ` ${extra}`));
    legend.append(item);
  });
  const box = html("div", "chart");
  card.append(legend, box);
  parent.append(card);
  let drawnWidth = 0;
  new ResizeObserver(() => {
    if (box.clientWidth === drawnWidth) return;
    drawnWidth = box.clientWidth;
    drawChart(box, series, now, axis);
  }).observe(box);
}

function renderLocker(parent, locker) {
  const latest = locker.readings.at(-1);
  const item = html("div", `locker slot-${locker.slot}`);
  item.append(html("b", "", locker.id));
  if (locker.address) item.append(html("div", "muted", locker.address));
  item.append(html("div", "muted", latest ? `Pomiar: ${full(latest.measured ?? latest.time)}` : "Brak odczytów"));
  if (locker.error) item.append(html("p", "warning", `Ostatni odczyt nieudany: ${locker.error}`));
  parent.append(item);
}

function renderTable(parent, lockers) {
  const table = html("table");
  const head = table.createTHead().insertRow();
  head.append(html("th", "", "Czas"), html("th", "", "Paczkomat"), html("th", "", "Indeks"));
  for (const { name, unit } of PARAMETERS) head.append(html("th", "", `${name} [${unit}]`));
  const body = table.createTBody();
  const rows = lockers.flatMap((locker) => locker.readings.map((r) => ({ ...r, id: locker.id })));
  for (const r of rows.sort((a, b) => b.time - a.time)) {
    const row = body.insertRow();
    row.append(html("td", "", full(r.time)), html("td", "", r.id), html("td", "", label(r.level)));
    for (const { key } of PARAMETERS) {
      const value = r.values?.[key];
      row.append(html("td", "", value == null ? "–" : number(value)));
    }
  }
  const scroll = html("div", "scroll");
  scroll.append(table);
  const details = html("details", "card");
  details.append(html("summary", "", "Pokaż odczyty w tabeli"), scroll);
  parent.append(details);
}

function render(lockers, now) {
  const content = document.getElementById("content");
  content.replaceChildren();
  if (!lockers.length) {
    content.append(html("p", "card", "Wybierz co najmniej jeden paczkomat z listy."));
    return;
  }
  const summary = html("div", "lockers");
  for (const locker of lockers) renderLocker(summary, locker);
  content.append(summary);
  if (!lockers.some((locker) => locker.readings.length)) return;

  renderChart(content, "Indeks jakości powietrza", lockers, now, {
    pick: (r) => (rank(r.level) < 0 ? null : rank(r.level)),
    makeAxis: () => LEVEL_AXIS,
  });
  for (const parameter of PARAMETERS) {
    renderChart(content, parameter.name, lockers, now, {
      pick: (r) => r.values?.[parameter.key] ?? null,
      makeAxis: (values) => numberAxis(parameter, values),
      note: (r) => {
        const norm = r.norms?.[parameter.key];
        return norm && `${norm.percent}% normy WHO (${withUnit(norm.limit, parameter)})`;
      },
    });
  }
  renderTable(content, lockers);
}

// Indeks w tablicy to kolor paczkomatu. Odznaczenie jednego nie zmienia kolorów pozostałych.
function loadSlots(ids) {
  let saved = [];
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? [];
  } catch { /* brak dostępu do pamięci lub uszkodzony zapis: użyj domyślnego wyboru */ }
  const slots = Array.from({ length: MAX_SELECTED }, (_, i) => (ids.includes(saved[i]) ? saved[i] : null));
  return slots.some(Boolean) ? slots : slots.map((_, i) => ids[i] ?? null);
}

function setupPicker(lockers, slots, onChange) {
  const picker = document.getElementById("picker");
  const summary = html("summary");
  const list = html("div", "options");
  const inputs = lockers.map((locker) => {
    const option = html("label");
    const input = html("input");
    input.type = "checkbox";
    input.value = locker.id;
    const text = html("span", "", locker.id);
    if (locker.address) text.append(html("span", "muted", ` ${locker.address}`));
    option.append(input, text);
    list.append(option);
    input.addEventListener("change", () => {
      slots[slots.indexOf(input.checked ? null : locker.id)] = input.checked ? locker.id : null;
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(slots));
      } catch { /* wybór zadziała, ale nie zostanie zapamiętany */ }
      refresh();
      onChange();
    });
    return input;
  });
  const refresh = () => {
    const count = slots.filter(Boolean).length;
    summary.textContent = `Paczkomaty: wybrano ${count} z ${lockers.length}`;
    for (const input of inputs) {
      input.checked = slots.includes(input.value);
      input.disabled = !input.checked && count === MAX_SELECTED;
    }
  };
  if (lockers.length > MAX_SELECTED) list.append(html("p", "muted", `Możesz porównać do ${MAX_SELECTED} paczkomatów.`));
  picker.append(summary, list);
  picker.hidden = false;
  document.addEventListener("click", (event) => {
    if (!picker.contains(event.target)) picker.open = false;
  });
  picker.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    picker.open = false;
    summary.focus();
  });
  refresh();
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
    const lockers = data.lockers.map((locker) => ({
      ...locker,
      readings: locker.readings
        .map((r) => ({ ...r, time: Date.parse(r.time) }))
        .filter((r) => r.time >= now - 24 * HOUR),
    }));
    const slots = loadSlots(lockers.map((locker) => locker.id));
    const update = () => render(
      slots.flatMap((id, slot) => (id ? [{ ...lockers.find((locker) => locker.id === id), slot }] : [])), now,
    );
    setupPicker(lockers, slots, update);
    update();
  } catch (error) {
    updated.textContent = `Nie udało się wczytać danych (${error.message}).`;
  }
}

main();
