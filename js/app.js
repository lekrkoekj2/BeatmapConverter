const $ = (id) => document.getElementById(id);
const [drop, file, status, result] = ["drop", "file", "status", "result"].map($);

/** Makes an element. Properties starting with "on" are event listeners, empty children are skipped. */
function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("on")) element.addEventListener(key.slice(2), value);
    else if (value === true) element.setAttribute(key, "");
    else if (value !== false && value != null) element.setAttribute(key, value);
  }
  element.append(...children.flat().filter((child) => child != null && child !== false && child !== ""));
  return element;
}

/* ---- The worker that converts ---- */
let worker, calls = 0;
const waiting = new Map();
function start() {
  worker?.terminate();
  waiting.clear();
  worker = new Worker(new URL("worker.js", import.meta.url), { type: "module" });
  worker.addEventListener("message", ({ data }) => {
    const call = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) call?.reject(new Error(data.error));
    else call?.resolve(data.result);
  });
  worker.addEventListener("error", () => {
    for (const call of waiting.values()) call.reject(new Error("Something went wrong while converting. The map may be too big for this browser."));
    waiting.clear();
  });
}
const ask = (type, value) => new Promise((resolve, reject) => {
  waiting.set(++calls, { resolve, reject });
  worker.postMessage({ id: calls, type, value });
});

/* ---- Opening a map ---- */
let coverUrl = null;
async function load(zip) {
  start(); // stops a map that's still being converted
  const mine = worker;
  result.replaceChildren();
  say(`Reading ${zip.name}…`);
  try {
    if (!zip.size) throw new Error("This file is empty, or it's a folder. Choose the ZIP file of a map.");
    const map = await ask("open", zip);
    if (mine !== worker) return;
    status.hidden = true;
    drop.classList.add("small");
    $("drop-title").textContent = "Convert another map";
    show(map, zip.name.replace(/\.zip$/i, ""));
  } catch (error) {
    if (mine === worker) say(error.message, true);
  }
}
function say(text, isError = false) {
  status.textContent = text;
  status.classList.toggle("error", isError);
  status.hidden = false;
}

file.addEventListener("change", () => {
  if (file.files[0]) load(file.files[0]);
  file.value = ""; // so the same file can be chosen again
});
// The whole page takes files, so a missed drop doesn't open the ZIP in the browser
let depth = 0;
const over = (on) => drop.classList.toggle("over", on);
addEventListener("dragenter", (event) => { event.preventDefault(); depth++; over(true); });
addEventListener("dragover", (event) => event.preventDefault());
addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; over(false); } });
addEventListener("drop", (event) => {
  event.preventDefault();
  depth = 0;
  over(false);
  if (event.dataTransfer.files[0]) load(event.dataTransfer.files[0]);
});

/* ---- Showing the map ---- */
const splitCommas = (text) => {
  const seen = new Map();
  for (const name of text.split(",").map((part) => part.trim())) if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  return [...seen.values()];
};
const pill = (diff) => h("span", { class: `pill d-${diff.difficulty}` }, diff.label);
let ids = 0;
function field(text, input, ...extra) {
  input.id = `field-${++ids}`;
  return h("div", { class: "field" }, h("label", { for: input.id }, text), input, ...extra);
}
const numberOf = (input, fallback) => (input.value.trim() !== "" && Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : fallback);

function show(map, name) {
  const toV3 = map.direction === "v4-v3";
  const target = toV3 ? "v3" : "v4";
  if (coverUrl) URL.revokeObjectURL(coverUrl);
  coverUrl = map.cover ? URL.createObjectURL(new Blob([map.cover.data], { type: /\.png$/i.test(map.cover.name) ? "image/png" : "image/jpeg" })) : null;
  glow(coverUrl);

  const card = h("section", { class: "card song-card" },
    coverUrl && h("img", { class: "cover", src: coverUrl, alt: "" }),
    h("div", { class: "info" },
      h("h2", { class: "song" }, map.title, map.subTitle && h("em", {}, ` ${map.subTitle}`)),
      h("p", { class: "artist" }, map.artist),
      h("div", { class: "pills" }, map.diffs.map(pill))),
    h("p", { class: "direction", "aria-label": `Converting from ${toV3 ? "v4 to v3" : "v3 to v4"}` }, toV3 ? "v4" : "v3", h("span", { "aria-hidden": "true" }, "→"), h("b", {}, target)));
  if (coverUrl) card.style.setProperty("--cover", `url("${coverUrl}")`);

  const notices = h("section", { class: "card section" });
  const { form, options } = toV3 ? formV3(map) : formV4(map, () => showNotices(notices, map, options(), target));
  showNotices(notices, map, options(), target);

  const note = h("p", { class: "dim", role: "status" });
  const button = h("button", { class: "primary", type: "button" }, `Download ${target} map`);
  button.addEventListener("click", async () => {
    button.disabled = true;
    note.classList.remove("error");
    note.textContent = "Making the ZIP file…";
    try {
      const url = URL.createObjectURL(await ask("build", options()));
      h("a", { href: url, download: `${name} (${target}).zip` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      note.textContent = `Downloaded "${name} (${target}).zip".`;
    } catch (error) {
      note.classList.add("error");
      note.textContent = error.message;
    }
    button.disabled = false;
  });
  result.replaceChildren(card, notices, form, h("section", { class: "card download" }, button, note));
}

/** Lists what changes. The same notice for several difficulties is shown once, with their names. */
function showNotices(section, map, options, target) {
  const groups = new Map();
  for (const notice of map.notices) {
    const diff = map.diffs.find((d) => d.label === notice.diff);
    if (notice.mode && diff && (options.diffs[diff.id]?.mode ?? diff.options[0]) !== notice.mode) continue;
    const key = [notice.level, notice.title, notice.text].join("\n");
    if (!groups.has(key)) groups.set(key, { ...notice, diffs: [] });
    if (notice.diff) groups.get(key).diffs.push(diff ?? { label: notice.diff });
  }
  const render = (level) => [...groups.values()].filter((group) => group.level === level).map(({ title, text, diffs }) =>
    h("li", { class: `notice ${level}` }, h("h3", {}, title), diffs.length > 0 && h("div", { class: "pills" }, diffs.map(pill)), h("p", {}, text)));
  const lost = render("loss"), info = render("info");
  section.replaceChildren(
    h("h2", {}, lost.length ? `What ${target} can't keep` : "No map data gets lost"),
    lost.length ? h("ul", { class: "notices" }, lost) : h("p", { class: "good" }, `All notes, lights and other map data fit in ${target}.`),
    ...(info.length ? [h("h2", {}, "Good to know"), h("ul", { class: "notices" }, info)] : []));
}

function tagOption(version) {
  const input = h("input", { type: "checkbox" });
  return { input, element: h("label", { class: "choice" }, input, `Add "(${version})" to the song subtitle`) };
}

/* ---- v4 → v3: one Mappers field, and an NJS for difficulties that lose their NJS changes ---- */
function formV3(map) {
  const mappers = h("input", { value: map.mappers, autocomplete: "off", spellcheck: "false" });
  const contributors = h("input", { type: "checkbox" });
  const tag = tagOption("v3");
  const njs = map.diffs.filter((diff) => diff.askNjs).map((diff) => ({
    diff, speed: h("input", { type: "number", step: "any", value: diff.njs }), offset: h("input", { type: "number", step: "any", value: diff.offset }),
  }));
  const form = h("section", { class: "card section" },
    h("h2", {}, "Check before you download"),
    field("Mappers", mappers),
    map.diffs.some((d) => d.mappers.length || d.lighters.length) && h("label", { class: "choice" }, contributors, "Add as contributors with roles taken from v4 data."),
    tag.element,
    njs.map(({ diff, speed, offset }) => h("div", { class: "diff" },
      h("div", { class: "diff-head" }, h("div", { class: "pills" }, pill(diff)), h("span", { class: "dim" }, "Loses its NJS changes")),
      h("div", { class: "fields" }, field("Note jump speed", speed), field("Start beat offset", offset)))));
  return {
    form,
    options: () => ({
      mappers: mappers.value, contributors: contributors.checked, tag: tag.input.checked,
      diffs: Object.fromEntries(njs.map(({ diff, speed, offset }) => [diff.id, { njs: numberOf(speed, diff.njs), offset: numberOf(offset, diff.offset) }])),
    }),
  };
}

/* ---- v3 → v4: mappers and lighters per difficulty, loudness, and what to do with mod data ---- */
function formV4(map, changed) {
  const people = (label, names) => {
    const input = h("input", { value: names.join(", "), placeholder: "Nobody", autocomplete: "off", spellcheck: "false" });
    const buttons = h("div", { class: "names" });
    const update = () => {
      const used = splitCommas(input.value).map((name) => name.toLowerCase());
      buttons.replaceChildren(...map.names.filter((name) => !used.includes(name.toLowerCase())).map((name) => h("button", {
        type: "button", "aria-label": `Add ${name} to ${label.toLowerCase()}`,
        onclick: () => { input.value = [...splitCommas(input.value), name].join(", "); update(); input.focus(); },
      }, `+ ${name}`)));
    };
    input.addEventListener("input", update);
    update();
    return { input, update, element: field(label, input, buttons) };
  };

  const rows = map.diffs.map((diff) => {
    const mappers = people("Mappers", diff.mappers), lighters = people("Lighters", diff.lighters);
    const row = { diff, mappers, lighters, mode: () => diff.options[0] };
    let choices = null;
    if (diff.options.length > 1) {
      const version = `v${diff.fileVersion[0]}`, mods = diff.mods.join(" and ");
      const radio = (value, title, text) => h("label", { class: "choice" },
        h("input", { type: "radio", name: `mode-${diff.id}`, value, checked: value === diff.options[0], onchange: changed }), h("span", {}, title, h("span", { class: "dim" }, text)));
      choices = h("fieldset", { class: "choices" }, h("legend", {}, `${mods} data`),
        radio("keep", `Keep this difficulty's ${version} file (recommended)`, "The effects keep working in the game."),
        radio("convert", "Convert to v4 anyway", `The effects won't show, because mods can't read them from v4 files.`));
      row.mode = () => choices.querySelector(":checked").value;
    }
    row.element = h("div", { class: "diff" },
      h("div", { class: "diff-head" }, h("div", { class: "pills" }, pill(diff)),
        map.diffs.length > 1 && h("button", {
          type: "button", class: "small-button", onclick: () => {
            for (const other of rows) for (const key of ["mappers", "lighters"]) { other[key].input.value = row[key].input.value; other[key].update(); }
          },
        }, "Use for all difficulties")),
      h("div", { class: "fields" }, mappers.element, lighters.element), choices);
    return row;
  });
  const tag = tagOption("v4");
  const lufs = h("input", { type: "number", step: "any", value: 0 });
  const loudness = field("Loudness (LUFS)", lufs, h("span", { class: "dim" }, "New in v4. Leave it at 0 if you don't know it."));
  loudness.classList.add("narrow");
  return {
    form: h("section", { class: "card section" },
      h("div", {}, h("h2", {}, "Fill in before you download"),
        h("p", { class: "dim" }, `v4 credits mappers and lighters per difficulty. ${map.levelAuthor ? `This map only says "${map.levelAuthor}", so check who did what.` : "This map doesn't say who made it."} Separate names with commas.`)),
      rows.map((row) => row.element), h("div", { class: "diff" }, loudness, tag.element)),
    options: () => ({
      lufs: numberOf(lufs, 0), tag: tag.input.checked,
      diffs: Object.fromEntries(rows.map((row) => [row.diff.id, { mappers: splitCommas(row.mappers.input.value), lighters: splitCommas(row.lighters.input.value), mode: row.mode() }])),
    }),
  };
}

/* ---- The blurred cover behind the top of the screen ---- */
function glow(url) {
  for (const layer of $("glow").children) { layer.classList.remove("on"); setTimeout(() => layer.remove(), 4200); }
  if (!url) return;
  const layer = h("div", { class: "glow-layer" });
  layer.style.backgroundImage = `url("${url}")`;
  $("glow").append(layer);
  layer.getBoundingClientRect(); // so the fade starts from invisible
  layer.classList.add("on");
}
