// Converting a whole map: Info.dat, the audio file's data, every difficulty and the list of what gets lost.
import { countObjects, findMods, lastBeat, toV3, toV4, v2ToV3 } from "./beatmap.js";
import { readAudio, sameTiming, timeline, toEvents, toRegions } from "./audio.js";

const RANKS = { Easy: 1, Normal: 3, Hard: 5, Expert: 7, ExpertPlus: 9 };
const NAMES = { ExpertPlus: "Expert+" };
const MOD = "Mapping Extensions";

const list = (value) => (Array.isArray(value) ? value : []);
const filled = (value) => value && typeof value === "object" && Object.keys(value).length > 0;
const encode = (json, indent) => new TextEncoder().encode(JSON.stringify(json, null, indent));
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
const omit = (object, names) => Object.fromEntries(Object.entries(object).filter(([key]) => !names.includes(key)));

export function parse(bytes) {
  return JSON.parse(new TextDecoder().decode(bytes).replace(/\0+$/, "")); // the decoder already drops a BOM
}

/** Names without duplicates, no matter the capitals. The first way a name is written wins. */
export function unique(names) {
  const seen = new Map();
  for (const name of names) {
    const clean = String(name ?? "").trim();
    if (clean && !seen.has(clean.toLowerCase())) seen.set(clean.toLowerCase(), clean);
  }
  return [...seen.values()];
}
export const splitNames = (text) => unique(String(text ?? "").split(/\s*[,&+]\s*|\s+(?:and|x|feat\.?|ft\.?)\s+/i));

/** Adds "(v3)" or "(v4)" at the end of the subtitle, in place of the one from an earlier conversion. */
export function subtitle(text, version) {
  if (!version) return text ?? "";
  return `${String(text ?? "").replace(/\s*\(v[34]\)\s*$/i, "").trimEnd()} (${version})`.trimStart();
}

/* ---- Files: found no matter the capitals, like on Windows ---- */
class Folder {
  constructor(files) {
    this.files = files;
    this.names = new Map([...files.keys()].map((name) => [name.toLowerCase(), name]));
  }
  find(name) { return typeof name === "string" && name ? this.names.get(name.toLowerCase()) : undefined; }
  get(name) { return this.files.get(this.find(name)); }
}
/** Gives out file names that aren't used yet. */
function namer(taken) {
  const used = new Set([...taken].map((name) => name.toLowerCase()));
  return (base, extension) => {
    let name = base + extension;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base}${n}${extension}`;
    used.add(name.toLowerCase());
    return name;
  };
}

/* ---- Custom data in Info.dat: "_difficultyLabel" in v3 is "difficultyLabel" in v4 ---- */
const KEEP = new Set(["_settings"]); // Heck reads this one with the underscore in both
function renameKeys(data, rename) {
  const result = {};
  // Keys that already have the right name go first, so a renamed one wins
  for (const key in data) if (rename(key) === key) result[key] = data[key];
  for (const key in data) if (rename(key) !== key) result[rename(key)] = data[key];
  return result;
}
const strip = (key) => (KEEP.has(key) ? key : key.replace(/^_/, ""));
const prefix = (key) => (key.startsWith("_") ? key : `_${key}`);
function renameInfoData(data, rename) {
  const result = renameKeys(data ?? {}, rename);
  const contributors = rename("_contributors") === "contributors" ? "contributors" : "_contributors";
  if (Array.isArray(result[contributors])) result[contributors] = result[contributors].map((c) => renameKeys(c, rename));
  const editors = contributors === "contributors" ? "editors" : "_editors";
  if (filled(result[editors])) {
    result[editors] = renameKeys(result[editors], (key) => (/^_?lastEditedBy$/.test(key) ? rename(key) : key));
  }
  return result;
}

/* ---- Colors: { r, g, b, a } from 0 to 1 in v3, "RRGGBBAA" in v4 ---- */
const COLORS = ["saberAColor", "saberBColor", "obstaclesColor", "environmentColor0", "environmentColor1", "environmentColor0Boost", "environmentColor1Boost"];
const toHex = (color) => ["r", "g", "b", "a"]
  .map((c) => Math.round(Math.min(1, Math.max(0, color[c] ?? (c === "a" ? 1 : 0))) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
function fromHex(hex) {
  const value = (at) => {
    const n = parseInt(String(hex).replace(/^#/, "").slice(at, at + 2), 16);
    return Number.isNaN(n) ? 1 : Number((n / 255).toFixed(7));
  };
  return { r: value(0), g: value(2), b: value(4), a: value(6) };
}
const SONGCORE_COLORS = {
  overrideNotes: { saberAColor: "_colorLeft", saberBColor: "_colorRight", obstaclesColor: "_obstacleColor" },
  overrideLights: {
    environmentColor0: "_envColorLeft", environmentColor1: "_envColorRight",
    environmentColor0Boost: "_envColorLeftBoost", environmentColor1Boost: "_envColorRightBoost",
  },
};

/* ---- Bookmarks: in the difficulty in v3, in "Bookmarks/ChroMapper.StandardExpert.bookmarks.dat" in v4 ---- */
const bookmarkFile = (characteristic, difficulty) => `Bookmarks/ChroMapper.${characteristic}${difficulty}.bookmarks.dat`;

/** Finds the bookmark files of every difficulty. The official editor can have more than one per difficulty. */
function readBookmarks(folder) {
  const found = [];
  for (const [name, bytes] of folder.files) {
    if (!/^bookmarks\/[^/]+\.bookmarks\.dat$/i.test(name)) continue;
    try {
      const { characteristic, difficulty, color, bookmarks } = parse(bytes);
      const { r, g, b, a } = fromHex(color ?? "00FFFF");
      found.push({
        name, key: `${characteristic}${difficultyName(difficulty)}`.toLowerCase(),
        bookmarks: list(bookmarks).map((o) => ({ b: o.beat ?? 0, n: o.text || o.label || "", c: [r, g, b, a] })),
      });
    } catch { /* not a bookmark file, so it's just copied */ }
  }
  return found;
}
function writeBookmarks(bookmarks, characteristic, difficulty) {
  const colors = bookmarkColors(bookmarks);
  return encode({
    name: "ChroMapper", characteristic, difficulty, color: colors.length === 1 ? colors[0] : "00FFFF",
    bookmarks: bookmarks.map((o) => ({ beat: o.b ?? 0, label: o.n ?? "", text: o.n ?? "" })),
  }, 2);
}
const bookmarkColors = (bookmarks) => [...new Set(bookmarks.map(({ c }) => {
  const [r, g, b] = Array.isArray(c) ? c : c ? [c.r, c.g, c.b] : [0, 1, 1];
  return toHex({ r, g, b }).slice(0, 6);
}))];

const isRotating = (characteristic) => /^(90|360)Degree$/.test(characteristic);
const difficultyName = (difficulty) => (difficulty === "Expert+" ? "ExpertPlus" : difficulty);
function label(characteristic, difficulty) {
  const name = NAMES[difficulty] ?? difficulty;
  return characteristic === "Standard" ? name : `${name} ${characteristic}`;
}

/** Opens the map in the ZIP file and finds out which way to convert it. */
export function open(allFiles) {
  const infos = [...allFiles.keys()].filter((name) => /(^|\/)info\.dat$/i.test(name) && !name.startsWith("__MACOSX/"))
    .sort((a, b) => a.split("/").length - b.split("/").length);
  if (!infos.length) {
    throw new Error([...allFiles.keys()].some((name) => /(^|\/)info\.json$/i.test(name))
      ? "This map is in the very old format with an info.json file. Open and save it in ChroMapper first."
      : "There's no Info.dat in this ZIP file. Upload the ZIP file of a whole map.");
  }
  const depth = infos[0].split("/").length;
  if (infos.filter((name) => name.split("/").length === depth).length > 1) throw new Error("There's more than one map in this ZIP file. Upload them one at a time.");

  const root = infos[0].slice(0, -"info.dat".length);
  const files = new Map();
  for (const [name, data] of allFiles) if (name.startsWith(root)) files.set(name.slice(root.length), data);
  const folder = new Folder(files);
  let info;
  try { info = parse(folder.get("info.dat")); } catch { throw new Error("The Info.dat of this map isn't valid JSON, so it can't be read."); }
  const version = String(info?.version ?? info?._version ?? "");
  if (version.startsWith("4") && Array.isArray(info.difficultyBeatmaps)) return analyzeV4(folder, info, version);
  if (Array.isArray(info?._difficultyBeatmapSets)) return analyzeV3(folder, info, version || "2.0.0");
  throw new Error(`This map has an Info.dat version that isn't supported${version ? ` (${version})` : ""}.`);
}

/** Reads a difficulty's file. Also gives its version, and why it can't be read when it can't. */
function readMap(folder, name) {
  const bytes = folder.get(name);
  if (!bytes) return { problem: `"${name}" isn't in the ZIP file` };
  try {
    const map = parse(bytes);
    const version = String(map.version ?? map._version ?? (map._notes ? "2.0.0" : ""));
    return /^[234]/.test(version) ? { map, version } : { problem: `"${name}" has an unknown version` };
  } catch {
    return { problem: `"${name}" isn't valid JSON` };
  }
}

function describe(folder, info, version, direction) {
  const v4 = direction === "v4-v3";
  const cover = folder.find(v4 ? info.coverImageFilename : info._coverImageFilename);
  return {
    direction, version,
    title: (v4 ? info.song?.title : info._songName) || "Untitled",
    subTitle: (v4 ? info.song?.subTitle : info._songSubName) || "",
    artist: (v4 ? info.song?.author : info._songAuthorName) || "",
    cover: cover && { name: cover, data: folder.files.get(cover) },
    notices: [], diffs: [],
  };
}

/* ================ v4 → v3 ================ */

function analyzeV4(folder, info, version) {
  const job = describe(folder, info, version, "v4-v3");
  const notice = (level, title, text, diff) => job.notices.push({ level, title, text, diff });
  const audio = info.audio ?? {};
  const bpm = audio.bpm > 0 ? audio.bpm : 120;

  let audioData = null;
  const audioDataName = folder.find(audio.audioDataFilename);
  if (audioDataName) try { audioData = parse(folder.files.get(audioDataName)); } catch { /* handled below */ }
  const frequency = audioData?.songFrequency || 44100;
  const regions = list(audioData?.bpmData);
  const bpmEvents = toEvents(regions, frequency);
  if (!audioData) notice("loss", "BPM changes", `The audio data file is missing or can't be read, so the whole song gets the ${bpm} BPM from Info.dat.`);

  if (audio.lufs || list(audioData?.lufsData).some((r) => r.l)) {
    notice("loss", "Loudness (LUFS)", "v3 can't store the loudness of a song. The game will play it at its own volume.");
  }
  if (info.songPreviewFilename && info.songPreviewFilename !== audio.songFilename) {
    notice("loss", "Separate preview song", `v3 always plays the preview from the song itself, so "${info.songPreviewFilename}" isn't used anymore. The file stays in the ZIP.`);
  }

  const bookmarkFiles = readBookmarks(folder);
  const schemes = list(info.colorSchemes).map((scheme) => {
    const both = scheme.useOverride ?? false;
    return { ...scheme, notes: scheme.overrideNotes ?? both, lights: scheme.overrideLights ?? both };
  });
  const partial = (scheme) => scheme && scheme.notes !== scheme.lights;

  list(info.difficultyBeatmaps).forEach((beatmap, id) => {
    const difficulty = difficultyName(beatmap.difficulty), characteristic = beatmap.characteristic ?? "Standard";
    const diff = { id, difficulty, characteristic, label: label(characteristic, difficulty), source: beatmap };
    diff.mappers = unique(list(beatmap.beatmapAuthors?.mappers));
    diff.lighters = unique(list(beatmap.beatmapAuthors?.lighters));
    diff.njs = beatmap.noteJumpMovementSpeed ?? 0;
    diff.offset = beatmap.noteJumpStartBeatOffset ?? 0;
    const loss = (title, text) => notice("loss", title, text, diff.label);

    const { map, version: mapVersion, problem } = readMap(folder, beatmap.beatmapDataFilename);
    if (problem) return loss("Difficulty left out", `${problem}, so this difficulty can't be converted.`);
    diff.fileVersion = mapVersion;
    if (!mapVersion.startsWith("4")) {
      diff.keep = true;
      diff.notes = countObjects(map);
      notice("info", `Already v${mapVersion[0]}`, "This difficulty's file already had the older format, so it's copied exactly.", diff.label);
    } else {
      const light = readMap(folder, beatmap.lightshowDataFilename);
      if (light.problem) loss("Lights", `${light.problem}, so this difficulty won't have lights.`);
      const mods = findMods(map, light.map);
      const { map: result, lost } = toV3(map, light.map, bpmEvents);
      diff.notes = countObjects(result);
      diff.bookmarkFiles = bookmarkFiles.filter((file) => file.key === `${characteristic}${difficulty}`.toLowerCase());
      if (diff.bookmarkFiles.length) { // these are what editors show, so they replace any in the difficulty itself
        const { bookmarks: _, ...customData } = result.customData ?? {};
        const bookmarks = new Map(diff.bookmarkFiles.flatMap((file) => file.bookmarks).map((o) => [`${o.b}\n${o.n}`, o]));
        if (bookmarks.size) Object.assign(customData, { bookmarks: [...bookmarks.values()].sort((a, b) => a.b - b.b), bookmarksUseOfficialBpmEvents: true });
        result.customData = customData;
        if (!filled(customData)) delete result.customData;
      }
      diff.output = encode(result);
      diff.lightshow = folder.find(beatmap.lightshowDataFilename);
      if (lost.njs) {
        diff.askNjs = true;
        loss("NJS changes", `v3 can't change the note jump speed during a song. ${plural(lost.njs, "NJS event")} will be gone and the whole difficulty uses one NJS, which you can set below.`);
      }
      if (lost.lightEasing) loss("Light easings", `v3 can only fade lights linearly. ${plural(lost.lightEasing, "light event")} with another easing will fade linearly.`);
      if (lost.mixedRotation) loss("Lane rotation", `v3 rotates everything on the same beat together. ${plural(lost.mixedRotation, "object")} had a different rotation than the rest of the beat and will end up in the wrong lane.`);
      if (lost.unknownGroup) loss("Unknown light groups", `${plural(lost.unknownGroup, "light group")} of an unknown type can't be converted.`);
      if (lost.broken) loss("Broken references", `${plural(lost.broken, "reference")} in the file pointed to data that doesn't exist, so those objects are left out.`);
      if (mods.length) {
        notice("info", `${mods.join(" and ")} data`, "Kept on every object. The mods ignore this data in v4 but do read it in v3, so it may start to do something. Test the map in the game.", diff.label);
      }
    }
    if (partial(schemes[beatmap.beatmapColorSchemeIdx])) diff.partial = schemes[beatmap.beatmapColorSchemeIdx];
    if (diff.partial) {
      const kind = diff.partial.notes ? "notes and walls" : "lights";
      loss("Color scheme for one part", `This difficulty only changes the colors of the ${kind}. v3 can only change all colors, so they're saved as SongCore colors instead, which only show with mods.`);
    }
    job.diffs.push(diff);
  });
  if (!job.diffs.length) throw new Error("None of the difficulties in this map can be read.");

  const everyone = unique([...job.diffs.flatMap((d) => d.mappers), ...job.diffs.flatMap((d) => d.lighters)]);
  job.mappers = everyone.join(", ");

  job.build = (options) => {
    const output = new Map(folder.files);
    output.delete(folder.find("info.dat"));
    const kept = new Set(job.diffs.filter((d) => d.keep).map((d) => folder.find(d.source.beatmapDataFilename)));
    for (const beatmap of list(info.difficultyBeatmaps)) {
      for (const name of [folder.find(beatmap.beatmapDataFilename), folder.find(beatmap.lightshowDataFilename)]) if (name && !kept.has(name)) output.delete(name);
    }
    if (audioDataName) output.delete(audioDataName);
    for (const diff of job.diffs) for (const file of diff.bookmarkFiles ?? []) output.delete(file.name);
    const unusedName = namer([...output.keys(), "Info.dat", "BPMInfo.dat"]);

    const environments = list(info.environmentNames);
    const environment = (rotating, fallback) => {
      const diff = job.diffs.find((d) => isRotating(d.characteristic) === rotating);
      return (diff && environments[diff.source.environmentNameIdx ?? 0]) || fallback;
    };
    const customData = renameInfoData(info.customData, prefix);
    const characteristics = list(customData._characteristicData);
    delete customData._characteristicData;
    if (options.contributors) {
      const people = new Map();
      for (const d of job.diffs) {
        for (const [role, names] of [["Mapper", d.mappers], ["Lighter", d.lighters]]) {
          for (const name of names) {
            const key = `${role}\n${name.toLowerCase()}`;
            if (!people.has(key)) people.set(key, { role, name, diffs: [] });
            people.get(key).diffs.push(d.label);
          }
        }
      }
      customData._contributors = [...list(customData._contributors), ...[...people.values()].map(({ role, name, diffs }) => ({
        _role: diffs.length === job.diffs.length ? role : `${role} (${diffs.join(", ")})`, _name: name, _iconPath: "",
      }))];
    }

    const sets = new Map();
    for (const diff of [...job.diffs].sort((a, b) => (RANKS[a.difficulty] ?? 0) - (RANKS[b.difficulty] ?? 0))) {
      const { source, id } = diff;
      const chosen = options.diffs?.[id] ?? {};
      let filename = folder.find(source.beatmapDataFilename);
      if (!diff.keep) {
        filename = unusedName(`${diff.difficulty}${diff.characteristic}`, ".dat");
        output.set(filename, diff.output);
      }
      const diffData = renameKeys(source.customData ?? {}, prefix);
      if (diff.partial) {
        const part = diff.partial.notes ? "overrideNotes" : "overrideLights";
        for (const [from, to] of Object.entries(SONGCORE_COLORS[part])) if (diff.partial[from] && !diffData[to]) diffData[to] = omit(fromHex(diff.partial[from]), ["a"]);
      }
      if (!sets.has(diff.characteristic)) sets.set(diff.characteristic, []);
      sets.get(diff.characteristic).push({
        ...renameKeys(omit(source, ["characteristic", "difficulty", "beatmapAuthors", "environmentNameIdx", "beatmapColorSchemeIdx", "noteJumpMovementSpeed", "noteJumpStartBeatOffset", "beatmapDataFilename", "lightshowDataFilename", "customData"]), prefix),
        _difficulty: diff.difficulty, _difficultyRank: RANKS[diff.difficulty] ?? 0, _beatmapFilename: filename,
        _noteJumpMovementSpeed: chosen.njs ?? diff.njs, _noteJumpStartBeatOffset: chosen.offset ?? diff.offset,
        _beatmapColorSchemeIdx: source.beatmapColorSchemeIdx ?? -1, _environmentNameIdx: source.environmentNameIdx ?? 0,
        ...(filled(diffData) ? { _customData: diffData } : {}),
      });
    }
    // The order that the characteristics had in the v4 file
    const order = [...new Set(job.diffs.map((d) => d.characteristic))];
    const result = {
      _version: "2.1.0",
      _songName: info.song?.title ?? "", _songSubName: subtitle(info.song?.subTitle, options.tag && "v3"), _songAuthorName: info.song?.author ?? "",
      _levelAuthorName: unique(options.mappers.split(",")).join(", "),
      _beatsPerMinute: bpm, _songTimeOffset: 0, _shuffle: 0, _shufflePeriod: 0.5,
      _previewStartTime: audio.previewStartTime ?? 0, _previewDuration: audio.previewDuration ?? 0,
      _songFilename: audio.songFilename ?? "", _coverImageFilename: info.coverImageFilename ?? "",
      _environmentName: environment(false, environments[0] ?? "DefaultEnvironment"),
      _allDirectionsEnvironmentName: environment(true, "GlassDesertEnvironment"),
      _environmentNames: environments,
      _colorSchemes: schemes.map((scheme) => ({
        useOverride: scheme.notes && scheme.lights,
        colorScheme: {
          colorSchemeId: scheme.colorSchemeName ?? "",
          ...Object.fromEntries(COLORS.filter((name) => scheme[name]).map((name) => [name, fromHex(scheme[name])])),
        },
      })),
      ...renameKeys(omit(info, ["version", "song", "audio", "songPreviewFilename", "coverImageFilename", "environmentNames", "colorSchemes", "difficultyBeatmaps", "customData"]), prefix),
      ...(filled(customData) ? { _customData: customData } : {}),
      _difficultyBeatmapSets: order.map((characteristic) => {
        const { characteristic: _, _characteristic, label, _label, iconPath, _iconPath, ...rest } = characteristics.find((c) => (c.characteristic ?? c._characteristic) === characteristic) ?? {};
        const setData = renameKeys(rest, prefix);
        if (label ?? _label) setData._characteristicLabel = label ?? _label;
        if (iconPath ?? _iconPath) setData._characteristicIconImageFilename = iconPath ?? _iconPath;
        return { _beatmapCharacteristicName: characteristic, ...(filled(setData) ? { _customData: setData } : {}), _difficultyBeatmaps: sets.get(characteristic) };
      }),
    };
    output.set("BPMInfo.dat", encode({
      _version: "2.0.0", _songSampleCount: audioData?.songSampleCount ?? 0, _songFrequency: frequency,
      _regions: regions.map((r) => ({ _startSampleIndex: r.si ?? 0, _endSampleIndex: r.ei ?? 0, _startBeat: r.sb ?? 0, _endBeat: r.eb ?? 0 })),
    }, 2));
    if (!audioData) output.delete("BPMInfo.dat");
    return new Map([["Info.dat", encode(result, 2)], ...output]);
  };
  return job;
}

/* ================ v3 → v4 ================ */

function analyzeV3(folder, info, version) {
  const job = describe(folder, info, version, "v3-v4");
  // "mode" is set when a notice only counts for one of the two ways to treat a difficulty
  const notice = (level, title, text, diff, mode) => job.notices.push({ level, title, text, diff, mode });
  const bpm = info._beatsPerMinute > 0 ? info._beatsPerMinute : 120;

  if (info._songTimeOffset) notice("loss", "Song time offset", `v4 can't start the song ${info._songTimeOffset} seconds off. Move the silence in the audio file itself, or the notes won't match the music.`);
  if (info._shuffle) notice("loss", "Shuffle", "v4 has no swing timing, so the shuffle setting will be gone.");

  const schemes = list(info._colorSchemes).map((entry) => ({ ...entry, colors: entry.colorScheme ?? {} }));
  if (schemes.some(({ colors }) => COLORS.some((name) => ["r", "g", "b", "a"].some((c) => colors[name]?.[c] > 1)))) {
    notice("loss", "Extra bright colors", "Some colors in the color schemes are brighter than 100%. v4 can't store that, so they'll be exactly 100%.");
  }
  if (schemes.length) notice("info", "Color precision", "v4 stores the colors of color schemes in 256 steps, so they may be rounded by an invisible amount.");

  const environments = [...list(info._environmentNames)];
  const environmentIndex = (name) => {
    if (!environments.includes(name)) environments.push(name);
    return environments.indexOf(name);
  };

  for (const set of list(info._difficultyBeatmapSets)) {
    const characteristic = set._beatmapCharacteristicName ?? "Standard";
    for (const beatmap of list(set._difficultyBeatmaps)) {
      const difficulty = difficultyName(beatmap._difficulty), name = beatmap._beatmapFilename;
      const diff = { id: job.diffs.length, difficulty, characteristic, label: label(characteristic, difficulty), source: beatmap, options: [] };
      const { map: original, version: mapVersion, problem } = readMap(folder, name);
      if (problem) {
        notice("loss", "Difficulty left out", `${problem}, so this difficulty can't be converted.`, diff.label);
        continue;
      }
      diff.fileVersion = mapVersion;
      diff.notes = countObjects(original);
      diff.last = lastBeat(original);
      diff.environment = beatmap._environmentNameIdx in environments ? beatmap._environmentNameIdx
        : environmentIndex((isRotating(characteristic) && info._allDirectionsEnvironmentName) || info._environmentName || "DefaultEnvironment");
      job.diffs.push(diff);

      const mods = findMods(original);
      const requirements = list(beatmap._customData?._requirements);
      if (requirements.includes(MOD)) mods.push(MOD);
      diff.mods = mods;
      if (mapVersion.startsWith("4")) { diff.options = ["keep"]; continue; }

      let map = original, lost = {};
      if (mapVersion.startsWith("2")) {
        if (mods.length) { // v2 has other custom data than v3, so only the file itself will do
          diff.options = ["keep"];
          notice("info", `${mods.join(" and ")} data`, "This difficulty has mod data in the v2 format. Mods can't read that from a v4 file, so the v4 map will use this difficulty's v2 file. That works in the game, and nothing in it changes.", diff.label);
          diff.timing = timeline(v2ToV3(original).map.bpmEvents, bpm);
          continue;
        }
        ({ map, lost } = v2ToV3(original));
        if (lost.unknownNote) notice("loss", "Unknown notes", `${plural(lost.unknownNote, "note")} of a type that doesn't exist will be left out.`, diff.label, "convert");
      }
      diff.timing = timeline(map.bpmEvents, bpm);
      const { bookmarks, bookmarksUseOfficialBpmEvents: _, ...customData } = map.customData ?? {};
      const result = toV4({ ...map, customData });
      result.bookmarks = list(bookmarks);
      diff.converted = result;
      diff.options = mods.length ? ["keep", "convert"] : ["convert"];
      if (mods.length) {
        const names = mods.join(" and ");
        notice("info", `${names} data`, `Mods can't read their data from v4 difficulty files. Everything keeps working because the v4 map will use this difficulty's v${mapVersion[0]} file, which the game supports.`, diff.label, "keep");
        notice("loss", `${names} effects`, "The data is copied into the v4 file, but the mods can't read it from there, so the effects won't show in the game.", diff.label, "convert");
      }
      if (bookmarkColors(result.bookmarks).length > 1) notice("loss", "Bookmark colors", "v4 has one color for all bookmarks in a difficulty, so they'll all be cyan.", diff.label, "convert");
      if (result.lost.intFx) notice("loss", "Integer FX events", `v4 doesn't have ${plural(result.lost.intFx, "integer FX event")}. The game never used these.`, diff.label, "convert");
      if (result.lost.fractionalRotation) notice("loss", "Lane rotation", "v4 only has whole degrees, so some rotations will be rounded.", diff.label, "convert");
      if (result.lost.broken) notice("loss", "Broken references", `${plural(result.lost.broken, "reference")} in the file pointed to data that doesn't exist and will be left out.`, diff.label, "convert");
    }
  }
  if (!job.diffs.length) throw new Error("None of the difficulties in this map can be read.");

  // v4 has one list of BPM changes for the whole song, v3 has one per difficulty. Use the most common one; the others stay v3 files.
  const timed = job.diffs.filter((d) => d.timing);
  const agree = (d) => timed.filter((other) => sameTiming(d.timing, other.timing)).length;
  const convertible = timed.filter((d) => d.converted);
  const shared = (convertible.length ? convertible : timed).reduce((best, d) => (!best || agree(d) > agree(best) ? d : best), null)?.timing ?? timeline([], bpm);
  for (const diff of convertible) {
    if (sameTiming(diff.timing, shared)) continue;
    diff.options = ["keep"];
    delete diff.converted;
    job.notices = job.notices.filter((n) => n.diff !== diff.label);
    notice("info", "Different BPM changes", `v4 shares its BPM changes between all difficulties, but this one has its own. To keep it on beat, the v4 map will use this difficulty's v${diff.fileVersion[0]} file, which the game supports.`, diff.label);
  }

  const songName = folder.find(info._songFilename);
  let audio = readAudio(folder.files.get(songName));
  const bpmInfoName = folder.find("BPMInfo.dat");
  let regions = null;
  if (bpmInfoName) {
    try {
      const old = parse(folder.files.get(bpmInfoName));
      const oldRegions = list(old._regions).map((r) => ({ si: r._startSampleIndex ?? 0, ei: r._endSampleIndex ?? 0, sb: r._startBeat ?? 0, eb: r._endBeat ?? 0 }));
      if (old._songFrequency > 0 && old._songSampleCount > 0) {
        audio ??= { samples: old._songSampleCount, frequency: old._songFrequency };
        // Only when it says the same as the difficulties, because those are what the game used
        const exact = timeline(toEvents(oldRegions, old._songFrequency), bpm);
        if (old._songFrequency === audio.frequency && oldRegions.length && sameTiming(exact, shared)) regions = oldRegions;
      }
    } catch { /* it's made again from the difficulties */ }
  }
  if (!audio) {
    const beat = Math.max(...job.diffs.map((d) => d.last)), step = shared.findLast((s) => s.b <= beat) ?? shared[0];
    audio = { samples: Math.ceil((step.s + ((beat - step.b) * 60) / step.m + 2) * 44100), frequency: 44100 };
    notice("loss", "Song length", `The length of the song can't be read${songName ? "" : " because the audio file isn't in the ZIP"}. It's estimated from the last note, so check the BPM changes in an editor.`);
  }
  regions ??= toRegions(shared, audio);

  // The people in Info.dat, to fill in the mappers and lighters with
  const contributors = list(info._customData?._contributors);
  const lighters = unique(contributors.filter((c) => /light/i.test(c?._role ?? "")).map((c) => c._name));
  job.names = splitNames(info._levelAuthorName);
  const onlyLights = new Set(contributors.filter((c) => /light/i.test(c?._role ?? "") && !/map|diff|expert|hard|easy|normal/i.test(c._role)).map((c) => String(c._name).trim().toLowerCase()));
  const mappers = job.names.filter((name) => !onlyLights.has(name.toLowerCase()));
  for (const diff of job.diffs) Object.assign(diff, { mappers: mappers.length ? mappers : job.names, lighters });
  job.names = unique([...job.names, ...contributors.map((c) => c?._name)]);
  job.levelAuthor = info._levelAuthorName ?? "";

  job.build = (options) => {
    const output = new Map(folder.files);
    output.delete(folder.find("info.dat"));
    if (bpmInfoName) output.delete(bpmInfoName);
    const mode = (diff) => (diff.options.includes(options.diffs?.[diff.id]?.mode) ? options.diffs[diff.id].mode : diff.options[0]);
    const kept = new Set(job.diffs.filter((d) => mode(d) === "keep").map((d) => folder.find(d.source._beatmapFilename)));
    for (const diff of job.diffs) {
      const name = folder.find(diff.source._beatmapFilename);
      if (!kept.has(name)) output.delete(name);
    }
    const unusedName = namer([...output.keys(), "Info.dat", "AudioData.dat"]);

    // Difficulties with equal lights share one file
    const lightshows = new Map();
    for (const diff of job.diffs) {
      if (mode(diff) !== "convert") continue;
      const json = JSON.stringify(diff.converted.lightshow);
      if (!lightshows.has(json)) lightshows.set(json, []);
      lightshows.get(json).push(diff);
    }
    const lightNames = new Map();
    for (const [json, diffs] of lightshows) {
      const name = unusedName(diffs.length > 1 ? "Common" : `${diffs[0].difficulty}${diffs[0].characteristic}`, ".lightshow.dat");
      output.set(name, new TextEncoder().encode(json));
      for (const diff of diffs) lightNames.set(diff, name);
    }
    if (kept.size) { // v3 files have their own lights, but Info.dat still has to point to an existing file
      const name = unusedName("Lightshow", ".dat");
      output.set(name, encode(toV4({}).lightshow));
      for (const diff of job.diffs) if (mode(diff) === "keep") lightNames.set(diff, name);
    }

    const customData = renameInfoData(info._customData, strip);
    const characteristicData = list(info._difficultyBeatmapSets).filter((set) => filled(set._customData)).map((set) => {
      const { _characteristicLabel, _characteristicIconImageFilename, ...rest } = set._customData;
      return {
        ...renameKeys(rest, strip), characteristic: set._beatmapCharacteristicName ?? "Standard",
        ...(_characteristicLabel ? { label: _characteristicLabel } : {}),
        ...(_characteristicIconImageFilename ? { iconPath: _characteristicIconImageFilename } : {}),
      };
    });
    if (characteristicData.length) customData.characteristicData = characteristicData;

    const result = {
      version: "4.0.1",
      song: { title: info._songName ?? "", subTitle: subtitle(info._songSubName, options.tag && "v4"), author: info._songAuthorName ?? "" },
      audio: {
        songFilename: info._songFilename ?? "", songDuration: Number((audio.samples / audio.frequency).toFixed(3)), audioDataFilename: "AudioData.dat",
        bpm, lufs: options.lufs || 0, previewStartTime: info._previewStartTime ?? 0, previewDuration: info._previewDuration ?? 0,
      },
      songPreviewFilename: info._songFilename ?? "", coverImageFilename: info._coverImageFilename ?? "",
      environmentNames: environments,
      colorSchemes: schemes.map(({ useOverride, colors }) => ({
        colorSchemeName: colors.colorSchemeId ?? "", overrideNotes: Boolean(useOverride), overrideLights: Boolean(useOverride),
        ...Object.fromEntries(COLORS.filter((name) => colors[name]).map((name) => [name, toHex(colors[name])])),
      })),
      ...renameKeys(omit(info, ["_version", "_songName", "_songSubName", "_songAuthorName", "_levelAuthorName", "_beatsPerMinute", "_songTimeOffset", "_shuffle", "_shufflePeriod", "_previewStartTime", "_previewDuration", "_songFilename", "_coverImageFilename", "_environmentName", "_allDirectionsEnvironmentName", "_environmentNames", "_colorSchemes", "_difficultyBeatmapSets", "_customData"]), strip),
      difficultyBeatmaps: job.diffs.map((diff) => {
        const { source } = diff, chosen = options.diffs?.[diff.id] ?? {};
        let filename = folder.find(source._beatmapFilename);
        if (mode(diff) === "convert") {
          filename = unusedName(`${diff.difficulty}${diff.characteristic}`, ".beatmap.dat");
          output.set(filename, encode(diff.converted.beatmap));
          if (diff.converted.bookmarks.length) {
            const name = bookmarkFile(diff.characteristic, diff.difficulty);
            if (folder.find(name)) output.delete(folder.find(name));
            output.set(name, writeBookmarks(diff.converted.bookmarks, diff.characteristic, diff.difficulty));
          }
        }
        const diffData = renameKeys(source._customData ?? {}, strip);
        // SongCore's white light colors in a color scheme have no place in v4 itself
        const scheme = schemes[source._beatmapColorSchemeIdx];
        if (scheme?.useOverride) {
          for (const [from, to] of [["environmentColorW", "envColorWhite"], ["environmentColorWBoost", "envColorWhiteBoost"]]) if (scheme.colors[from]) diffData[to] = scheme.colors[from];
        }
        return {
          ...renameKeys(omit(source, ["_difficulty", "_difficultyRank", "_beatmapFilename", "_noteJumpMovementSpeed", "_noteJumpStartBeatOffset", "_beatmapColorSchemeIdx", "_environmentNameIdx", "_customData"]), strip),
          characteristic: diff.characteristic, difficulty: diff.difficulty,
          beatmapAuthors: { mappers: unique(chosen.mappers ?? diff.mappers), lighters: unique(chosen.lighters ?? diff.lighters) },
          environmentNameIdx: diff.environment, beatmapColorSchemeIdx: source._beatmapColorSchemeIdx in schemes ? source._beatmapColorSchemeIdx : -1,
          noteJumpMovementSpeed: source._noteJumpMovementSpeed ?? 0, noteJumpStartBeatOffset: source._noteJumpStartBeatOffset ?? 0,
          beatmapDataFilename: filename, lightshowDataFilename: lightNames.get(diff),
          ...(filled(diffData) ? { customData: diffData } : {}),
        };
      }),
      ...(filled(customData) ? { customData } : {}),
    };
    output.set("AudioData.dat", encode({ version: "4.0.0", songChecksum: "", songSampleCount: audio.samples, songFrequency: audio.frequency, bpmData: regions, lufsData: [] }, 2));
    return new Map([["Info.dat", encode(result, 2)], ...output]);
  };
  return job;
}

/** The part of a job that the page needs: everything except the converted files. */
export function summary(job) {
  const { build, diffs, ...rest } = job;
  return {
    ...rest,
    diffs: diffs.map(({ id, label, difficulty, characteristic, fileVersion, notes, mappers, lighters, njs, offset, askNjs, options, mods }) =>
      ({ id, label, difficulty, characteristic, fileVersion, notes, mappers, lighters, njs, offset, askNjs, options, mods })),
  };
}
