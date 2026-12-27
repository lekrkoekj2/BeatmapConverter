// Converting the contents of a difficulty: v2 → v3, v3 → v4 and v4 → v3.
// Format reference: https://bsmg.wiki/mapping/map-format/beatmap.html and /lightshow.html

const EPSILON = 0.001; // beats closer together than this count as the same moment
const list = (value) => (Array.isArray(value) ? value.filter((item) => item && typeof item === "object") : []);
const byBeat = (key = "b") => (a, b) => a[key] - b[key];
const filled = (value) => value && typeof value === "object" && Object.keys(value).length > 0;

/** The fields of an object that aren't part of the format: custom data, and anything unknown. */
function extras(object, known) {
  let rest;
  for (const key in object) if (!known.has(key)) (rest ??= {})[key] = object[key];
  return rest;
}
const keys = (text) => new Set(text.split(" "));

/** Reads the given fields, with 0 for a missing one, just like the game does. */
function pick(object, fields) {
  const result = {};
  for (const [to, from] of fields) result[to] = object[from] ?? 0;
  return result;
}
const same = (text) => text.split(" ").map((key) => [key, key]);
const flip = (fields) => fields.map(([a, b]) => [b, a]);

/** A v4 "...Data" list, in which equal entries are only stored once. */
class Table {
  items = [];
  #index = new Map();
  add(item) {
    const key = JSON.stringify(item);
    let index = this.#index.get(key);
    if (index === undefined) {
      index = this.items.push(item) - 1;
      this.#index.set(key, index);
    }
    return index;
  }
}

const FILTER = same("c f p t r n s l d");
const FILTER_KEYS = keys("c f p t r n s l d");

// The four kinds of event box groups. Fields are [v4 name, v3 name].
const GROUPS = [
  {
    type: 1, v3: "lightColorEventBoxGroups", boxes: "lightColorEventBoxes", events: "lightColorEvents", inner: "e",
    box: [["w", "w"], ["d", "d"], ["s", "r"], ["t", "t"], ["b", "b"], ["e", "i"]],
    event: same("c f sb sf").concat([["b", "s"]]),
  },
  {
    type: 2, v3: "lightRotationEventBoxGroups", boxes: "lightRotationEventBoxes", events: "lightRotationEvents", inner: "l",
    box: [...same("w d s t b a"), ["e", "i"], ["f", "r"]],
    event: [...same("p e r l"), ["d", "o"]],
  },
  {
    type: 3, v3: "lightTranslationEventBoxGroups", boxes: "lightTranslationEventBoxes", events: "lightTranslationEvents", inner: "l",
    box: [...same("w d s t b a"), ["e", "i"], ["f", "r"]],
    event: same("p e t"),
  },
  {
    type: 4, v3: "vfxEventBoxGroups", boxes: "fxEventBoxes", events: "floatFxEvents", inner: "l",
    box: [...same("w d s t b"), ["e", "i"]],
    event: [...same("p v"), ["e", "i"]],
  },
].map((group) => {
  const color = group.type === 1;
  return {
    ...group,
    box3: flip(group.box), event3: flip(group.event),
    boxKeys3: new Set([...group.box.map((f) => f[1]), "f", group.inner]),
    boxKeys4: new Set(group.box.map((f) => f[0])),
    eventKeys3: new Set([...group.event.map((f) => f[1]), "b", ...(color ? ["i"] : [])]),
    eventKeys4: new Set([...group.event.map((f) => f[0]), ...(color ? ["p", "e"] : [])]),
  };
});

const NOTE = same("x y c d a"), BOMB = same("x y"), WALL = same("d x y w h"), WAYPOINT = same("x y d");
const EVENT = [["t", "et"], ["i", "i"], ["f", "f"]];

const TOP3 = keys("version bpmEvents rotationEvents colorNotes bombNotes obstacles sliders burstSliders waypoints basicBeatmapEvents colorBoostBeatmapEvents lightColorEventBoxGroups lightRotationEventBoxGroups lightTranslationEventBoxGroups vfxEventBoxGroups _fxEventsCollection basicEventTypesWithKeywords useNormalEventsAsCompatibleEvents customData");
const TOP4 = keys("version colorNotes colorNotesData bombNotes bombNotesData obstacles obstaclesData arcs arcsData chains chainsData spawnRotations spawnRotationsData njsEvents njsEventData customData");
const LIGHT4 = keys("version basicEvents basicEventsData colorBoostEvents colorBoostEventsData waypoints waypointsData basicEventTypesWithKeywords eventBoxGroups indexFilters lightColorEventBoxes lightColorEvents lightRotationEventBoxes lightRotationEvents lightTranslationEventBoxes lightTranslationEvents fxEventBoxes floatFxEvents useNormalEventsAsCompatibleEvents customData");

/** Tells how far the lanes are rotated at a beat. Early events (e = 0) count on their own beat, late ones only after it. */
function rotationReader(events) {
  if (!events.length) return () => 0;
  const total = (chosen) => {
    let sum = 0;
    return chosen.sort(byBeat()).map((e) => ({ b: e.b, sum: (sum += e.r) }));
  };
  const early = total(events.filter((e) => !e.late)), late = total(events.filter((e) => e.late));
  const before = (steps, beat) => {
    let low = 0, high = steps.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (steps[middle].b < beat) low = middle + 1; else high = middle;
    }
    return low ? steps[low - 1].sum : 0;
  };
  return (beat) => before(early, beat + EPSILON) + before(late, beat - EPSILON);
}

/** The number of times something went missing, by what it was. */
const counter = () => {
  const counts = {};
  return { counts, add: (what, n = 1) => { counts[what] = (counts[what] ?? 0) + n; } };
};

export function toV4(map) {
  const lost = counter();
  const rotation = rotationReader(list(map.rotationEvents).map((e) => ({ b: e.b ?? 0, r: e.r ?? 0, late: e.e === 1 })));
  const lane = (beat) => {
    const r = rotation(beat), whole = Math.round(r);
    if (Math.abs(r - whole) > EPSILON) lost.add("fractionalRotation");
    return whole;
  };

  const notes = new Table(), bombs = new Table(), walls = new Table(), arcs = new Table(), chains = new Table();
  const simple = (items, table, fields, known) => list(items).map((o) => {
    const b = o.b ?? 0;
    return { ...extras(o, known), b, r: lane(b), i: table.add(pick(o, fields)) };
  }).sort(byBeat());

  const beatmap = {
    version: "4.1.0",
    colorNotes: simple(map.colorNotes, notes, NOTE, keys("b x y c d a")),
    bombNotes: simple(map.bombNotes, bombs, BOMB, keys("b x y")),
    obstacles: simple(map.obstacles, walls, WALL, keys("b d x y w h")),
    arcs: list(map.sliders).map((o) => {
      const hb = o.b ?? 0, tb = o.tb ?? 0;
      return {
        ...extras(o, ARC_KEYS), hb, hr: lane(hb), hi: notes.add(pick({ ...o, a: 0 }, NOTE)),
        tb, tr: lane(tb), ti: notes.add({ x: o.tx ?? 0, y: o.ty ?? 0, c: o.c ?? 0, d: o.tc ?? 0, a: 0 }),
        ai: arcs.add({ m: o.mu ?? 0, tm: o.tmu ?? 0, a: o.m ?? 0 }),
      };
    }).sort(byBeat("hb")),
    chains: list(map.burstSliders).map((o) => {
      const hb = o.b ?? 0, tb = o.tb ?? 0;
      return {
        ...extras(o, CHAIN_KEYS), hb, hr: lane(hb), tb, tr: lane(tb), i: notes.add(pick({ ...o, a: 0 }, NOTE)),
        ci: chains.add({ tx: o.tx ?? 0, ty: o.ty ?? 0, c: o.sc ?? 0, s: o.s ?? 0 }),
      };
    }).sort(byBeat("hb")),
    colorNotesData: notes.items, bombNotesData: bombs.items, obstaclesData: walls.items, arcsData: arcs.items, chainsData: chains.items,
    njsEvents: [], njsEventData: [],
    ...extras(map, TOP3),
  };
  if (filled(map.customData)) beatmap.customData = map.customData;

  const events = new Table(), boosts = new Table(), waypoints = new Table(), filters = new Table();
  const plain = (items, table, data, known) => list(items).map((o) => ({ ...extras(o, known), b: o.b ?? 0, i: table.add(data(o)) })).sort(byBeat());
  const lightshow = {
    version: "4.0.0",
    basicEvents: plain(map.basicBeatmapEvents, events, (o) => pick(o, EVENT), keys("b et i f")),
    basicEventsData: events.items,
    colorBoostEvents: plain(map.colorBoostBeatmapEvents, boosts, (o) => ({ b: o.o ? 1 : 0 }), keys("b o")),
    colorBoostEventsData: boosts.items,
    waypoints: plain(map.waypoints, waypoints, (o) => pick(o, WAYPOINT), keys("b x y d")),
    waypointsData: waypoints.items,
    basicEventTypesWithKeywords: map.basicEventTypesWithKeywords ?? { d: [] },
    eventBoxGroups: [],
    indexFilters: filters.items,
  };

  const floats = Array.isArray(map._fxEventsCollection?._fl) ? map._fxEventsCollection._fl : [];
  if (list(map._fxEventsCollection?._il).length) lost.add("intFx", map._fxEventsCollection._il.length);
  for (const group of GROUPS) {
    const boxTable = new Table(), eventTable = new Table();
    for (const g of list(map[group.v3])) {
      const boxes = list(g.e).map((box) => {
        let inner = Array.isArray(box[group.inner]) ? box[group.inner] : [];
        if (group.type === 4) inner = inner.map((index) => floats[index] ?? (lost.add("broken"), null));
        const filter = box.f ?? { f: 1, p: 1 };
        return {
          ...extras(box, group.boxKeys3),
          f: filters.add({ ...extras(filter, FILTER_KEYS), ...pick(filter, FILTER) }),
          e: boxTable.add(pick(box, group.box)),
          l: list(inner).map((e) => {
            const data = pick(e, group.event);
            // v3: 0 = instant, 1 = transition, 2 = extend. v4 has "extend" and an easing instead.
            if (group.type === 1) Object.assign(data, { p: e.i === 2 ? 1 : 0, e: e.i ? 0 : -1 });
            return { ...extras(e, group.eventKeys3), b: e.b ?? 0, i: eventTable.add(data) };
          }),
        };
      });
      lightshow.eventBoxGroups.push({ ...extras(g, GROUP_KEYS), b: g.b ?? 0, g: g.g ?? 0, t: group.type, e: boxes });
    }
    lightshow[group.boxes] = boxTable.items;
    lightshow[group.events] = eventTable.items;
  }
  lightshow.eventBoxGroups.sort(byBeat());
  lightshow.useNormalEventsAsCompatibleEvents = map.useNormalEventsAsCompatibleEvents ?? false;
  return { beatmap, lightshow, lost: lost.counts };
}
const ARC_KEYS = keys("c b x y d mu tb tx ty tc tmu m"), CHAIN_KEYS = keys("c b x y d tb tx ty sc s"), GROUP_KEYS = keys("b g t e");

export function toV3(beatmap, lightshow = {}, bpmEvents = []) {
  const lost = counter();
  const lookup = (table, index) => {
    const data = table?.[index ?? 0];
    if (!data) lost.add("broken");
    return data;
  };

  // In v4 every object has its own rotation; in v3 only events can rotate the lanes, for everything after them.
  const spawn = list(beatmap.spawnRotations).flatMap((e) => {
    const data = lookup(beatmap.spawnRotationsData, e.i);
    return data ? [{ b: e.b ?? 0, r: data.r ?? 0, late: data.t === 1 }] : [];
  });
  const lanes = [];
  for (const kind of ["colorNotes", "bombNotes", "obstacles"]) for (const o of list(beatmap[kind])) lanes.push({ b: o.b ?? 0, r: o.r ?? 0 });
  for (const kind of ["chains", "arcs"]) {
    for (const o of list(beatmap[kind])) lanes.push({ b: o.hb ?? 0, r: o.hr ?? 0 });
    for (const o of list(beatmap[kind])) lanes.push({ b: o.tb ?? 0, r: o.tr ?? 0 });
  }
  let rotationEvents = spawn.map((e) => ({ b: e.b, e: e.late ? 1 : 0, r: e.r }));
  if (lanes.some((o) => o.r)) {
    const base = rotationReader(spawn);
    rotationEvents = [];
    let current = 0, beat = -Infinity;
    for (const o of lanes.sort(byBeat())) {
      const r = o.r + base(o.b);
      if (o.b - beat > EPSILON) {
        beat = o.b;
        if (r !== current) rotationEvents.push({ b: o.b, e: 0, r: r - current });
        current = r;
      } else if (r !== current) lost.add("mixedRotation");
    }
  }

  const simple = (items, table, build, known, dataKeys) => list(items).flatMap((o) => {
    const data = lookup(table, o.i);
    return data ? [{ ...extras(data, dataKeys), ...extras(o, known), b: o.b ?? 0, ...build(data) }] : [];
  }).sort(byBeat());
  const placed = keys("b r i"), timed = keys("b i");

  const map = {
    version: "3.3.0",
    bpmEvents,
    rotationEvents,
    colorNotes: simple(beatmap.colorNotes, beatmap.colorNotesData, (d) => pick(d, NOTE), placed, keys("x y c d a")),
    bombNotes: simple(beatmap.bombNotes, beatmap.bombNotesData, (d) => pick(d, BOMB), placed, keys("x y")),
    obstacles: simple(beatmap.obstacles, beatmap.obstaclesData, (d) => pick(d, WALL), placed, keys("d x y w h")),
    sliders: list(beatmap.arcs).flatMap((o) => {
      const head = lookup(beatmap.colorNotesData, o.hi), tail = lookup(beatmap.colorNotesData, o.ti), arc = lookup(beatmap.arcsData, o.ai);
      if (!head || !tail || !arc) return [];
      return [{
        ...extras(o, keys("hb tb hr tr hi ti ai")), c: head.c ?? 0, b: o.hb ?? 0, x: head.x ?? 0, y: head.y ?? 0, d: head.d ?? 0, mu: arc.m ?? 0,
        tb: o.tb ?? 0, tx: tail.x ?? 0, ty: tail.y ?? 0, tc: tail.d ?? 0, tmu: arc.tm ?? 0, m: arc.a ?? 0,
      }];
    }).sort(byBeat()),
    burstSliders: list(beatmap.chains).flatMap((o) => {
      const head = lookup(beatmap.colorNotesData, o.i), chain = lookup(beatmap.chainsData, o.ci);
      if (!head || !chain) return [];
      return [{
        ...extras(o, keys("hb tb hr tr i ci")), c: head.c ?? 0, b: o.hb ?? 0, x: head.x ?? 0, y: head.y ?? 0, d: head.d ?? 0,
        tb: o.tb ?? 0, tx: chain.tx ?? 0, ty: chain.ty ?? 0, sc: chain.c ?? 0, s: chain.s ?? 0,
      }];
    }).sort(byBeat()),
    waypoints: simple(lightshow.waypoints, lightshow.waypointsData, (d) => pick(d, WAYPOINT), timed, keys("x y d")),
    basicBeatmapEvents: simple(lightshow.basicEvents, lightshow.basicEventsData, (d) => pick(d, flip(EVENT)), timed, keys("t i f")),
    colorBoostBeatmapEvents: simple(lightshow.colorBoostEvents, lightshow.colorBoostEventsData, (d) => ({ o: Boolean(d.b) }), timed, keys("b")),
  };

  const floats = new Table();
  for (const group of GROUPS) map[group.v3] = [];
  for (const g of list(lightshow.eventBoxGroups).sort(byBeat())) {
    const group = GROUPS.find((kind) => kind.type === g.t);
    if (!group) { lost.add("unknownGroup"); continue; }
    const boxes = list(g.e).flatMap((box) => {
      const filter = lookup(lightshow.indexFilters, box.f), data = lookup(lightshow[group.boxes], box.e);
      if (!filter || !data) return [];
      const inner = list(box.l).flatMap((e) => {
        const event = lookup(lightshow[group.events], e.i);
        if (!event) return [];
        const result = { ...extras(event, group.eventKeys4), ...extras(e, timed), b: e.b ?? 0, ...pick(event, group.event3) };
        if (group.type === 1) {
          const easing = event.e ?? 0;
          if (event.p !== 1 && easing > 0) lost.add("lightEasing");
          result.i = event.p === 1 ? 2 : easing === -1 ? 0 : 1;
        }
        return [group.type === 4 ? floats.add(result) : result];
      });
      return [{
        ...extras(data, group.boxKeys4), ...extras(box, keys("f e l")),
        f: { ...extras(filter, FILTER_KEYS), ...pick(filter, FILTER) }, ...pick(data, group.box3), [group.inner]: inner,
      }];
    });
    map[group.v3].push({ ...extras(g, GROUP_KEYS), b: g.b ?? 0, g: g.g ?? 0, ...(group.type === 4 ? { t: 1 } : {}), e: boxes });
  }
  map._fxEventsCollection = { _fl: floats.items, _il: [] };
  map.basicEventTypesWithKeywords = lightshow.basicEventTypesWithKeywords ?? { d: [] };
  map.useNormalEventsAsCompatibleEvents = lightshow.useNormalEventsAsCompatibleEvents ?? false;
  Object.assign(map, extras(beatmap, TOP4), extras(lightshow, LIGHT4));
  const customData = { ...lightshow.customData, ...beatmap.customData };
  if (filled(customData)) map.customData = customData;

  const njs = list(beatmap.njsEvents).filter((e) => beatmap.njsEventData?.[e.i ?? 0]?.d);
  if (njs.length) lost.add("njs", njs.length);
  return { map, lost: lost.counts };
}

const LEGACY_ROTATION = [-60, -45, -30, -15, 15, 30, 45, 60];
const bare = (key) => key.replace(/^_/, "");

/** Converts a v2 difficulty without mod data to v3. */
export function v2ToV3(map) {
  const lost = counter();
  const custom = (o) => (filled(o._customData) ? { customData: o._customData } : {});
  const result = {
    version: "3.3.0", bpmEvents: [], rotationEvents: [], colorNotes: [], bombNotes: [], obstacles: [], sliders: [], burstSliders: [],
    waypoints: list(map._waypoints).map((o) => ({ b: o._time ?? 0, x: o._lineIndex ?? 0, y: o._lineLayer ?? 0, d: o._offsetDirection ?? 0 })),
    basicBeatmapEvents: [], colorBoostBeatmapEvents: [],
    basicEventTypesWithKeywords: {
      d: list(map._specialEventsKeywordFilters?._keywords).map((o) => ({ k: o._keyword, e: o._specialEvents ?? [] })),
    },
    useNormalEventsAsCompatibleEvents: true,
  };
  for (const o of list(map._notes)) {
    const note = { b: o._time ?? 0, x: o._lineIndex ?? 0, y: o._lineLayer ?? 0, ...custom(o) };
    if (o._type === 3) result.bombNotes.push(note);
    else if (o._type === 1 || !o._type) result.colorNotes.push({ ...note, c: o._type ?? 0, d: o._cutDirection ?? 0, a: 0 });
    else lost.add("unknownNote");
  }
  for (const o of list(map._obstacles)) {
    const [y, h] = o._type === 1 ? [2, 3] : o._type === 2 ? [o._lineLayer ?? 0, o._height ?? 0] : [0, 5];
    result.obstacles.push({ b: o._time ?? 0, x: o._lineIndex ?? 0, y, d: o._duration ?? 0, w: o._width ?? 0, h, ...custom(o) });
  }
  for (const o of list(map._sliders)) {
    result.sliders.push({
      c: o._colorType ?? 0, b: o._headTime ?? 0, x: o._headLineIndex ?? 0, y: o._headLineLayer ?? 0, d: o._headCutDirection ?? 0,
      mu: o._headControlPointLengthMultiplier ?? 0, tb: o._tailTime ?? 0, tx: o._tailLineIndex ?? 0, ty: o._tailLineLayer ?? 0,
      tc: o._tailCutDirection ?? 0, tmu: o._tailControlPointLengthMultiplier ?? 0, m: o._sliderMidAnchorMode ?? 0, ...custom(o),
    });
  }
  for (const o of list(map._events)) {
    const b = o._time ?? 0, value = o._value ?? 0;
    if (o._type === 5) result.colorBoostBeatmapEvents.push({ b, o: value === 1 });
    else if (o._type === 14 || o._type === 15) result.rotationEvents.push({ b, e: o._type - 14, r: LEGACY_ROTATION[value] ?? 0 });
    else if (o._type === 100) result.bpmEvents.push({ b, m: o._floatValue ?? 0 });
    else result.basicBeatmapEvents.push({ b, et: o._type ?? 0, i: value, f: o._floatValue ?? 1, ...custom(o) });
  }
  if (filled(map._customData)) {
    result.customData = {};
    for (const [key, value] of Object.entries(map._customData)) {
      if (key === "_bookmarks") result.customData.bookmarks = list(value).map((o) => ({ b: o._time, n: o._name, ...(o._color ? { c: o._color } : {}) }));
      else if (key === "_BPMChanges" || key === "_bpmChanges") {
        result.customData.BPMChanges = list(value).map((o) => ({ b: o._time, m: o._BPM ?? o._bpm, p: o._beatsPerBar, o: o._metronomeOffset }));
      } else result.customData[bare(key)] = value;
    }
  }
  return { map: result, lost: lost.counts };
}

const CHROMA = /^(color|lightID|lightGradient|propID|prop|propMult|step|stepMult|speed|speedMult|preciseSpeed|direction|rotation|lockRotation|lockPosition|nameFilter|reset|counterSpin|lerpType|easing|spawnEffect|disableSpawnEffect|environment|environmentRemoval|materials)$/;
const EDITOR = /^(isAnchor|paul)$/; // left behind by editors, not used by mods
const GLOBAL = /^(environment|environmentRemoval|materials|pointDefinitions|customEvents|fake\w+)$/;

/** Which mods a v2, v3 or v4 file has custom data for: a list of "Chroma" and "Noodle Extensions". */
export function findMods(...files) {
  const seen = new Set();
  const read = (data) => { if (filled(data)) for (const key in data) seen.add(bare(key)); };
  const walk = (value) => {
    for (const item of list(value)) {
      read(item.customData ?? item._customData);
      if (Array.isArray(item.e)) walk(item.e);
      if (Array.isArray(item.l)) walk(item.l);
    }
  };
  for (const file of files) {
    for (const key in file) if (Array.isArray(file[key])) walk(file[key]);
    const global = file?.customData ?? file?._customData;
    for (const key in global) if (GLOBAL.test(bare(key)) && filled(global[key])) seen.add(bare(key));
  }
  const used = [...seen].filter((key) => key && !EDITOR.test(key));
  const mods = [];
  if (used.some((key) => CHROMA.test(key))) mods.push("Chroma");
  if (used.some((key) => !CHROMA.test(key))) mods.push("Noodle Extensions");
  return mods;
}

export function countObjects(map) {
  const count = (...names) => names.reduce((sum, name) => sum + list(map[name]).length, 0);
  return map._notes ? list(map._notes).filter((n) => n._type !== 3).length : count("colorNotes");
}

/** The last beat on which something happens, for when the length of the song is unknown. */
export function lastBeat(map) {
  let last = 0;
  for (const key in map) for (const o of list(map[key])) last = Math.max(last, o.b ?? o._time ?? 0, o.tb ?? 0);
  return last;
}
