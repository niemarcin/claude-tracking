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
const DAY = 24 * HOUR;
const MIN_RANGE = 2 * HOUR; // największe przybliżenie
const MAX_GAP = 3 * HOUR; // dłuższa przerwa przerywa linię, a starszy pomiar nie jest bieżący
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

// Wspólny zakres czasu wszystkich wykresów, dzięki czemu przybliżenie jednego przybliża wszystkie.
const view = {
  min: 0, max: 0, start: 0, end: 0, listeners: new Set(), frame: 0,
  reset(now = this.max) {
    this.min = now - DAY;
    this.max = now;
    this.set(this.min, now);
  },
  set(start, end) {
    const range = Math.max(MIN_RANGE, Math.min(DAY, end - start));
    this.start = Math.max(this.min, Math.min(this.max - range, start));
    this.end = this.start + range;
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.listeners.forEach((listener) => listener()));
  },
  // factor < 1 przybliża; czas center zostaje w tym samym miejscu ekranu
  zoom(factor, center = (this.start + this.end) / 2) {
    const range = Math.max(MIN_RANGE, Math.min(DAY, (this.end - this.start) * factor));
    const start = center - ((center - this.start) / (this.end - this.start)) * range;
    this.set(start, start + range);
  },
  get zoomed() { return this.end - this.start < DAY - 1; },
};

function timeTicks(width) {
  const minutes = [15, 30, 60, 120, 180, 360, 720]
    .find((m) => (view.end - view.start) / (m * 60e3) <= width / 56) ?? 720;
  const tick = new Date(view.start);
  tick.setHours(0, 0, 0, 0);
  const ticks = [];
  for (; tick <= view.end; tick.setMinutes(tick.getMinutes() + minutes)) {
    if (tick >= view.start) ticks.push(+tick);
  }
  return ticks;
}

// Pomiary paczkomatów różnią się o kilka minut, więc łączymy je w grupy z jednej godziny.
function groupTimes(series) {
  const times = series.flatMap((s) => s.data.filter((r) => r.value !== null).map((r) => r.time)).sort((a, b) => a - b);
  const groups = [];
  for (const time of times) {
    if (!groups.length || time - groups.at(-1) > HOUR / 2) groups.push(time);
  }
  return groups;
}

let chartCount = 0;

// series: [{ name, slot, data: [{ time, value }] }], gdzie value === null oznacza brak pomiaru
function createChart(box, series, title, makeAxis) {
  const clipId = `clip-${++chartCount}`;
  const times = groupTimes(series);
  const tip = html("div", "tip");
  tip.hidden = true;
  box.tabIndex = 0;
  box.setAttribute("role", "img");
  box.setAttribute("aria-label", `${title}, ostatnie 24 godziny: ${series.map((s) => s.name).join("; ")}. `
    + "Strzałki przełączają pomiary, plus i minus zmieniają przybliżenie, zero przywraca cały zakres.");
  let selected = null; // czas wskazany kursorem
  let plot = null; // przeliczniki bieżącego rysunku

  function draw() {
    const width = box.clientWidth;
    if (!width) return;
    const inView = (r) => r.time >= view.start && r.time <= view.end;
    const all = series.flatMap((s) => s.data).filter((r) => r.value !== null);
    const visible = all.filter(inView);
    const axis = makeAxis((visible.length ? visible : all).map((r) => r.value));
    const { left, row, ticks } = axis;
    const right = width - 10, top = 12;
    const bottom = top + row * (ticks.length - 1);
    const lowest = ticks[0].value, highest = ticks.at(-1).value;
    const x = (time) => left + ((time - view.start) / (view.end - view.start)) * (right - left);
    const y = (value) => bottom - ((value - lowest) / (highest - lowest)) * (bottom - top);
    plot = { axis, x, width, timeAt: (px) => view.start + ((px - left) / (right - left)) * (view.end - view.start) };

    const chart = svg("svg", { viewBox: `0 0 ${width} ${bottom + 32}`, height: bottom + 32, "aria-hidden": true });
    const clip = svg("clipPath", { id: clipId });
    clip.append(svg("rect", { x: left - 5, y: 0, width: right - left + 10, height: bottom + 12 }));
    chart.append(clip);
    for (const { value, name } of ticks) {
      chart.append(
        svg("line", { class: "grid", x1: left, x2: right, y1: y(value), y2: y(value) }),
        svg("text", { x: 0, y: y(value) + 4 }, name),
      );
    }
    for (const time of timeTicks(right - left)) {
      chart.append(svg("text", { x: x(time), y: bottom + 26, "text-anchor": "middle" }, clock(time)));
    }
    const lines = svg("g", { "clip-path": `url(#${clipId})` });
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
        if (inView(r)) group.append(svg("circle", { class: "dot", cx: x(r.time), cy: lineY(r.value), r: 3.5 }));
      });
      group.prepend(svg("path", { class: "line", d: path }));
      lines.append(group);
    });
    chart.append(lines);
    if (selected !== null && (selected < view.start || selected > view.end)) selected = null;
    if (selected !== null) {
      chart.append(svg("line", { class: "cross", x1: x(selected), x2: x(selected), y1: top, y2: bottom }));
    }
    box.replaceChildren(chart, tip);
    drawTip();
  }

  function drawTip() {
    tip.hidden = selected === null;
    if (tip.hidden) return;
    tip.replaceChildren(html("div", "", full(selected)));
    for (const { name, slot, data } of series) {
      const near = data.filter((r) => r.value !== null && Math.abs(r.time - selected) <= HOUR / 2)
        .sort((a, b) => Math.abs(a.time - selected) - Math.abs(b.time - selected))[0];
      const line = html("div");
      line.append(html("span", `key slot-${slot}`), html("b", "", near ? plot.axis.describe(near.value) : "Brak danych"), ` ${name}`);
      if (near) line.append(html("span", "muted", ` ${clock(near.time)}`));
      tip.append(line);
    }
    tip.style.left = "0";
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.max(half, Math.min(plot.width - half, plot.x(selected)))}px`;
  }

  const select = (time) => {
    if (time === selected) return;
    selected = time;
    draw();
  };
  const visibleTimes = () => times.filter((time) => time >= view.start && time <= view.end);
  const position = (event) => event.clientX - box.getBoundingClientRect().left;
  const point = (event) => {
    const target = plot.timeAt(position(event));
    select(visibleTimes().reduce(
      (best, time) => (best === null || Math.abs(time - target) < Math.abs(best - target) ? time : best), null));
  };

  // Jeden wskaźnik przesuwa przybliżony wykres, dwa palce go skalują.
  const pointers = new Map();
  let gesture = null;
  const startGesture = () => {
    const xs = [...pointers.values()];
    gesture = xs.length ? {
      start: view.start, range: view.end - view.start,
      middle: xs.reduce((a, b) => a + b) / xs.length,
      spread: xs.length > 1 ? Math.max(20, Math.abs(xs[0] - xs[1])) : null,
    } : null;
  };
  box.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || pointers.size === 2) return;
    pointers.set(event.pointerId, position(event));
    box.setPointerCapture(event.pointerId);
    startGesture();
    point(event);
  });
  box.addEventListener("pointermove", (event) => {
    if (!pointers.has(event.pointerId)) {
      if (event.pointerType === "mouse") point(event);
      return;
    }
    pointers.set(event.pointerId, position(event));
    const xs = [...pointers.values()];
    if (xs.length === 1 && !view.zoomed) {
      point(event);
      return;
    }
    const middle = xs.reduce((a, b) => a + b) / xs.length;
    if (xs.length === 1 && Math.abs(middle - gesture.middle) < 4) return;
    selected = null;
    const pixels = plot.x(view.end) - plot.x(view.start);
    const origin = plot.x(view.start);
    const range = gesture.spread
      ? Math.max(MIN_RANGE, Math.min(DAY, gesture.range * gesture.spread / Math.max(20, Math.abs(xs[0] - xs[1]))))
      : gesture.range;
    const anchor = gesture.start + ((gesture.middle - origin) / pixels) * gesture.range;
    const start = anchor - ((middle - origin) / pixels) * range;
    view.set(start, start + range);
  });
  for (const type of ["pointerup", "pointercancel"]) {
    box.addEventListener(type, (event) => {
      if (pointers.delete(event.pointerId)) startGesture();
    });
  }
  box.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "mouse" && !pointers.size) select(null);
  });
  box.addEventListener("dblclick", (event) => view.zoom(0.5, plot.timeAt(position(event))));
  // Samo kółko przewija stronę; z Ctrl (tak zgłasza się też gest na touchpadzie) skaluje wykres.
  box.addEventListener("wheel", (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    view.zoom(Math.exp(Math.max(-50, Math.min(50, event.deltaY)) / 150), plot.timeAt(position(event)));
  }, { passive: false });
  box.addEventListener("focus", () => {
    if (box.matches(":focus-visible")) select(visibleTimes().at(-1) ?? null);
  });
  box.addEventListener("blur", () => select(null));
  box.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const visible = visibleTimes();
    const index = visible.indexOf(selected);
    const actions = {
      ArrowLeft: () => select(visible[Math.max(0, index < 0 ? visible.length - 1 : index - 1)] ?? null),
      ArrowRight: () => select(visible[Math.min(visible.length - 1, index + 1)] ?? null),
      "+": () => view.zoom(0.5, selected ?? undefined),
      "=": () => view.zoom(0.5, selected ?? undefined),
      "-": () => view.zoom(2, selected ?? undefined),
      0: () => view.reset(),
    };
    if (!actions[event.key]) return;
    event.preventDefault();
    actions[event.key]();
  });
  view.listeners.add(draw);
  new ResizeObserver(() => {
    if (box.clientWidth !== plot?.width) draw();
  }).observe(box);
}

function renderToolbar(parent) {
  const bar = html("div", "toolbar");
  const range = html("span", "range");
  const button = (text, title, action) => {
    const node = html("button", "", text);
    node.type = "button";
    node.title = title;
    node.setAttribute("aria-label", title);
    node.addEventListener("click", action);
    return node;
  };
  const shift = (direction) => () => {
    const step = direction * (view.end - view.start) / 2;
    view.set(view.start + step, view.end + step);
  };
  const back = button("←", "Wcześniej", shift(-1));
  const forward = button("→", "Później", shift(1));
  const zoomIn = button("+", "Przybliż", () => view.zoom(0.5));
  const zoomOut = button("−", "Oddal", () => view.zoom(2));
  const reset = button("24 h", "Pokaż cały zakres", () => view.reset());
  const update = () => {
    range.textContent = `${full(view.start)} – ${full(view.end)}`;
    zoomIn.disabled = view.end - view.start <= MIN_RANGE + 1;
    zoomOut.disabled = reset.disabled = !view.zoomed;
    back.disabled = view.start <= view.min + 1;
    forward.disabled = view.end >= view.max - 1;
  };
  bar.append(range, back, forward, zoomOut, zoomIn, reset);
  parent.append(bar, html("p", "muted hint",
    "Rozsuń wykres dwoma palcami, kliknij go dwukrotnie albo użyj Ctrl + kółko, żeby przybliżyć. Potem przeciągaj na boki."));
  view.listeners.add(update);
  update();
}

const current = (locker, now) => {
  const latest = locker.readings.at(-1);
  return latest && now - latest.time <= MAX_GAP ? latest : null;
};

// Karta jednego parametru: legenda z bieżącymi wartościami i wspólny wykres.
function renderChart(parent, title, lockers, now, { pick, makeAxis, note }) {
  const series = lockers.map((locker) => ({
    name: locker.name, slot: locker.slot,
    data: locker.readings.map((r) => ({ time: r.time, value: pick(r) })),
  }));
  const values = series.flatMap((s) => s.data.map((r) => r.value)).filter((value) => value !== null);
  if (!values.length) return;
  const { describe } = makeAxis(values);
  const card = html("section", "card");
  card.append(html("h2", "", title));
  const legend = html("ul", "legend");
  for (const locker of lockers) {
    const reading = current(locker, now);
    const value = reading ? pick(reading) : null;
    const item = html("li");
    item.append(
      html("span", `key slot-${locker.slot}`), `${locker.name} `,
      html("b", "", value === null ? "Brak aktualnych danych" : describe(value)),
    );
    const extra = value === null ? null : note?.(reading);
    if (extra) item.append(html("span", "muted", ` ${extra}`));
    legend.append(item);
  }
  const box = html("div", "chart");
  card.append(legend, box);
  parent.append(card);
  createChart(box, series, title, makeAxis);
}

function renderLocker(parent, locker, now) {
  const item = html("div", `locker slot-${locker.slot}`);
  item.append(
    html("b", "", locker.name),
    html("div", "muted", locker.id),
    html("div", "muted", `Ostatni pomiar: ${full(locker.readings.at(-1).time)}`),
  );
  if (!current(locker, now)) item.append(html("p", "warning", "Brak nowszych danych."));
  if (locker.error) item.append(html("p", "warning", `Ostatni odczyt nieudany: ${locker.error}`));
  parent.append(item);
}

function renderTable(parent, lockers) {
  const table = html("table");
  const head = table.createTHead().insertRow();
  head.append(html("th", "", "Czas"), html("th", "", "Paczkomat"), html("th", "", "Indeks"));
  for (const { name, unit } of PARAMETERS) head.append(html("th", "", `${name} [${unit}]`));
  const body = table.createTBody();
  const rows = lockers.flatMap((locker) => locker.readings.map((r) => ({ ...r, name: locker.name })));
  for (const r of rows.sort((a, b) => b.time - a.time)) {
    const row = body.insertRow();
    row.append(html("td", "", full(r.time)), html("td", "", r.name), html("td", "", label(r.level)));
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

function render(lockers, now, anyAvailable) {
  const content = document.getElementById("content");
  content.replaceChildren();
  view.listeners.clear();
  if (!lockers.length) {
    content.append(html("p", "card", anyAvailable
      ? "Wybierz co najmniej jeden paczkomat z listy."
      : "Żaden paczkomat nie ma danych z ostatnich 24 godzin."));
    return;
  }
  const summary = html("div", "lockers");
  for (const locker of lockers) renderLocker(summary, locker, now);
  content.append(summary);
  renderToolbar(content);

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
  const unavailable = new Set(lockers.filter((locker) => !locker.available).map((locker) => locker.id));
  const inputs = lockers.map((locker) => {
    const option = html("label");
    const input = html("input");
    input.type = "checkbox";
    input.value = locker.id;
    const text = html("span", "", locker.name);
    text.append(html("span", "muted", ` ${locker.id}`));
    if (!locker.available) {
      text.append(html("span", "unavailable", "dane niedostępne"));
      option.className = "disabled";
    }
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
      input.disabled = unavailable.has(input.value) || (!input.checked && count === MAX_SELECTED);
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
    const lockers = data.lockers.map((locker) => {
      const readings = locker.readings
        .map((r) => ({ ...r, time: Date.parse(r.time) }))
        .filter((r) => r.time >= now - DAY);
      return { ...locker, name: locker.name ?? locker.id, readings, available: readings.length > 0 };
    });
    const available = lockers.filter((locker) => locker.available);
    const slots = loadSlots(available.map((locker) => locker.id));
    view.reset(now);
    const update = () => render(
      slots.flatMap((id, slot) => (id ? [{ ...available.find((locker) => locker.id === id), slot }] : [])),
      now, available.length > 0,
    );
    setupPicker(lockers, slots, update);
    update();
  } catch (error) {
    updated.textContent = `Nie udało się wczytać danych (${error.message}).`;
  }
}

main();
