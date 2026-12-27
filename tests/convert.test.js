// Run with: deno test --allow-read tests
import { toV3, toV4, v2ToV3 } from "../js/beatmap.js";
import { sameTiming, timeline, toEvents, toRegions } from "../js/audio.js";
import { open, parse, splitNames, subtitle, unique } from "../js/convert.js";
import { readZip, writeZip } from "../js/zip.js";

function equal(actual, expected, message = "") {
  const sort = (v) => (Array.isArray(v) ? v.map(sort) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v);
  const [a, b] = [JSON.stringify(sort(actual)), JSON.stringify(sort(expected))];
  if (a !== b) throw new Error(`${message}\n  got:      ${a}\n  expected: ${b}`);
}
const encode = (json) => new TextEncoder().encode(JSON.stringify(json));
const filter = { c: 1, f: 2, p: 3, t: 4, r: 1, n: 2, s: 5, l: 0.5, d: 3 };

// Every kind of object, with a different value in every field
const FULL = {
  version: "3.3.0",
  bpmEvents: [],
  rotationEvents: [{ b: 4, e: 0, r: 15 }, { b: 8, e: 0, r: -30 }],
  colorNotes: [{ b: 2, x: 1, y: 2, c: 1, d: 5, a: 10, customData: { color: [1, 0, 0] } }, { b: 4, x: 2, y: 0, c: 0, d: 1, a: 0 }, { b: 8, x: 3, y: 1, c: 1, d: 8, a: 0 }],
  bombNotes: [{ b: 5, x: 3, y: 1 }],
  obstacles: [{ b: 6, d: 1.5, x: 2, y: 2, w: 1, h: 3 }],
  sliders: [{ c: 1, b: 2, x: 1, y: 2, d: 5, mu: 0.7, tb: 3, tx: 2, ty: 1, tc: 4, tmu: 1.2, m: 2 }],
  burstSliders: [{ c: 0, b: 7, x: 0, y: 1, d: 3, tb: 7.5, tx: 2, ty: 0, sc: 4, s: 0.8 }],
  waypoints: [{ b: 1, x: 1, y: 2, d: 3 }],
  basicBeatmapEvents: [{ b: 1, et: 4, i: 6, f: 0.5, customData: { lightID: [1, 2] } }],
  colorBoostBeatmapEvents: [{ b: 1, o: true }, { b: 2, o: false }],
  lightColorEventBoxGroups: [{ b: 1, g: 2, e: [{ f: filter, w: 1, d: 2, r: 0.3, t: 1, b: 1, i: 3, e: [0, 1, 2].map((i) => ({ b: i, i, c: 1, s: 0.9, f: 4, sb: 0.2, sf: 1 })) }] }],
  lightRotationEventBoxGroups: [{ b: 1, g: 3, e: [{ f: filter, w: 1, d: 2, s: 30, t: 2, b: 1, i: 2, a: 1, r: 1, l: [{ b: 0.5, p: 1, e: 3, r: 90, o: 2, l: 4 }] }] }],
  lightTranslationEventBoxGroups: [{ b: 1, g: 4, e: [{ f: filter, w: 1, d: 2, s: 30, t: 2, b: 1, i: 2, a: 2, r: 1, l: [{ b: 0.5, p: 1, e: 3, t: 9 }] }] }],
  vfxEventBoxGroups: [{ b: 1, g: 5, t: 1, e: [{ f: filter, w: 1, d: 2, s: 30, t: 2, b: 1, i: 2, l: [0, 1] }] }],
  _fxEventsCollection: { _fl: [{ b: 0.5, p: 1, i: 3, v: 9 }, { b: 1, p: 0, i: 0, v: 2 }], _il: [] },
  basicEventTypesWithKeywords: { d: [{ k: "SECRET", e: [40, 41] }] },
  useNormalEventsAsCompatibleEvents: true,
  customData: { time: 12, bookmarks: [{ b: 1, n: "Drop" }] },
};

Deno.test("v3 → v4 → v3 keeps every field of every object", () => {
  const { beatmap, lightshow, lost } = toV4(FULL);
  equal(lost, {});
  const back = toV3(beatmap, lightshow);
  equal(back.lost, {});
  equal(back.map, FULL);
});

Deno.test("v3 → v4 matches the documented field names", () => {
  const { beatmap, lightshow } = toV4(FULL);
  equal(beatmap.arcs[0], { hb: 2, tb: 3, hr: 0, tr: 0, hi: 3, ti: 4, ai: 0 });
  equal(beatmap.arcsData[0], { m: 0.7, tm: 1.2, a: 2 });
  equal(beatmap.chainsData[0], { tx: 2, ty: 0, c: 4, s: 0.8 });
  equal(beatmap.colorNotes.map((n) => n.r), [0, 15, -15]);
  equal(lightshow.lightColorEventBoxes[0], { w: 1, d: 2, s: 0.3, t: 1, b: 1, e: 3 });
  equal(lightshow.lightColorEvents.map((e) => [e.p, e.e]), [[0, -1], [0, 0], [1, 0]]);
  equal(lightshow.lightRotationEventBoxes[0], { w: 1, d: 2, s: 30, t: 2, b: 1, e: 2, a: 1, f: 1 });
  equal(lightshow.lightRotationEvents[0], { p: 1, e: 3, r: 90, d: 2, l: 4 });
  equal(lightshow.floatFxEvents[0], { p: 1, e: 3, v: 9 });
  equal(lightshow.eventBoxGroups.map((g) => g.t), [1, 2, 3, 4]);
});

Deno.test("early and late rotation", () => {
  const { beatmap } = toV4({ rotationEvents: [{ b: 4, e: 1, r: 15 }, { b: 6, e: 0, r: 30 }], colorNotes: [{ b: 4 }, { b: 5 }, { b: 6 }] });
  equal(beatmap.colorNotes.map((n) => n.r), [0, 15, 45]);
});

Deno.test("v4 → v3 reports what v3 can't do", () => {
  const { lost } = toV3({
    colorNotes: [{ b: 1, r: 15 }, { b: 1, r: 30 }, { b: 2, i: 9 }], colorNotesData: [{}],
    njsEvents: [{ b: 1 }, { b: 2, i: 1 }], njsEventData: [{ d: 0 }, { d: 2, e: 1 }],
  }, {
    eventBoxGroups: [{ t: 1, e: [{ l: [{}, { i: 1 }] }] }, { t: 7 }], indexFilters: [{ f: 1 }], lightColorEventBoxes: [{}], lightColorEvents: [{ e: 5 }, { e: 5, p: 1 }],
  });
  equal(lost, { mixedRotation: 1, broken: 1, unknownGroup: 1, lightEasing: 1, njs: 1 });
});

Deno.test("v2 → v3", () => {
  const { map } = v2ToV3({
    _notes: [{ _time: 1, _lineIndex: 2, _lineLayer: 1, _type: 1, _cutDirection: 4 }, { _time: 2, _type: 3 }],
    _obstacles: [{ _time: 1, _type: 0, _duration: 1, _width: 2 }, { _time: 1, _type: 1, _duration: 1, _width: 2 }],
    _events: [{ _time: 0, _type: 100, _floatValue: 150 }, { _time: 1, _type: 5, _value: 1 }, { _time: 1, _type: 15, _value: 7 }, { _time: 1, _type: 2, _value: 3 }],
  });
  equal(map.colorNotes, [{ b: 1, x: 2, y: 1, c: 1, d: 4, a: 0 }]);
  equal(map.bombNotes, [{ b: 2, x: 0, y: 0 }]);
  equal(map.obstacles.map((o) => [o.y, o.h]), [[0, 5], [2, 3]]);
  equal(map.bpmEvents, [{ b: 0, m: 150 }]);
  equal(map.rotationEvents, [{ b: 1, e: 1, r: 60 }]);
  equal(map.basicBeatmapEvents, [{ b: 1, et: 2, i: 3, f: 1 }]);
});

Deno.test("BPM changes survive samples", () => {
  const events = [{ b: 0, m: 128 }, { b: 33.5, m: 87.25 }, { b: 200, m: 174 }];
  const regions = toRegions(timeline(events, 100), { samples: 44100 * 300, frequency: 44100 });
  equal(toEvents(regions, 44100), events);
  if (sameTiming(timeline(events, 100), timeline([], 128))) throw new Error("should differ");
});

Deno.test("a BPM change shorter than a sample still counts", () => {
  const steps = timeline([{ b: 0, m: 106 }, { b: 8.98, m: 100000 }, { b: 9, m: 106 }], 106);
  const back = timeline(toEvents(toRegions(steps, { samples: 44100 * 60, frequency: 44100 }), 44100), 106);
  if (!sameTiming(steps, back)) throw new Error(JSON.stringify(back));
});

Deno.test("subtitle", () => {
  equal([subtitle("", "v3"), subtitle("ft. A", "v4"), subtitle("ft. A (v4)", "v3"), subtitle("(v4)", "v3"), subtitle("ft. A (v4)", false), subtitle(undefined, false)],
    ["(v3)", "ft. A (v4)", "ft. A (v3)", "(v3)", "ft. A (v4)", ""]);
});

Deno.test("names", () => {
  equal(unique([" Lekrkoekj", "lekrkoekj", "", "Olaf"]), ["Lekrkoekj", "Olaf"]);
  equal(splitNames("Gabriel x Habryka, Max & Alex, max"), ["Gabriel", "Habryka", "Max", "Alex"]);
});

const V4_INFO = {
  version: "4.0.1", song: { title: "A", subTitle: "B", author: "C" },
  audio: { songFilename: "song.egg", songDuration: 10, audioDataFilename: "AudioData.dat", bpm: 120, lufs: -5, previewStartTime: 1, previewDuration: 2 },
  songPreviewFilename: "preview.egg", coverImageFilename: "c.png", environmentNames: ["WeaveEnvironment", "GlassDesertEnvironment"],
  colorSchemes: [{ colorSchemeName: "X", overrideNotes: true, overrideLights: false, saberAColor: "FF0000FF" }],
  difficultyBeatmaps: [["ExpertPlus", "Standard", ["Ann", "Bob"], ["Cy"]], ["Easy", "Standard", ["bob"], ["Ann"]], ["Hard", "360Degree", ["Dee"], []]].map(([difficulty, characteristic, mappers, lighters], i) => ({
    characteristic, difficulty, beatmapAuthors: { mappers, lighters }, environmentNameIdx: i === 2 ? 1 : 0, beatmapColorSchemeIdx: i === 1 ? 0 : -1,
    noteJumpMovementSpeed: 16, noteJumpStartBeatOffset: 0.5, beatmapDataFilename: `${i}.beatmap.dat`, lightshowDataFilename: "Common.lightshow.dat", customData: { difficultyLabel: "Hi" },
  })),
  customData: { contributors: [{ role: "r", name: "n", iconPath: "i.png" }], characteristicData: [{ characteristic: "Standard", label: "L", iconPath: "p.png" }] },
};

Deno.test("a whole v4 map → v3 → v4, through ZIP files", async () => {
  const { beatmap, lightshow } = toV4(FULL);
  const files = new Map([
    ["Map/Info.dat", encode(V4_INFO)], ["Map/song.egg", new Uint8Array(100)], ["Map/é.txt", encode("extra")],
    ["Map/AudioData.dat", encode({ version: "4.0.0", songSampleCount: 441000, songFrequency: 44100, bpmData: [{ si: 0, ei: 220500, sb: 0, eb: 10 }, { si: 220500, ei: 441000, sb: 10, eb: 30 }] })],
    ["Map/Bookmarks/ChroMapper.StandardEasy.bookmarks.dat", encode({ name: "ChroMapper", characteristic: "Standard", difficulty: "Easy", color: "FF0000", bookmarks: [{ beat: 90, label: "Verse", text: "Verse" }, { beat: 24, label: "Intro", text: "Intro" }] })],
    ["Map/autosaves/1/Bookmarks/ChroMapper.StandardEasy.bookmarks.dat", encode({ characteristic: "Standard", difficulty: "Easy", bookmarks: [{ beat: 1, text: "Old" }] })],
    ...[0, 1, 2].map((i) => [`Map/${i}.beatmap.dat`, encode(beatmap)]), ["Map/Common.lightshow.dat", encode(lightshow)],
  ]);
  const zipped = await readZip(await (await writeZip(files)).arrayBuffer());
  equal([...zipped.keys()], [...files.keys()]);
  const job = open(zipped);
  equal(job.direction, "v4-v3");
  equal(job.mappers, "Ann, Bob, Dee, Cy");
  equal(job.notices.filter((n) => n.level === "loss").map((n) => n.title), ["Loudness (LUFS)", "Separate preview song", "Color scheme for one part"]);

  const v3 = job.build({ mappers: "Ann, Bob, ann,, Cy", contributors: true, tag: true, diffs: {} });
  const info = parse(v3.get("Info.dat"));
  equal(info._levelAuthorName, "Ann, Bob, Cy");
  equal(info._songSubName, "B (v3)");
  equal([info._environmentName, info._allDirectionsEnvironmentName], ["WeaveEnvironment", "GlassDesertEnvironment"]);
  equal(info._difficultyBeatmapSets.map((s) => s._difficultyBeatmaps.map((d) => d._difficulty)), [["Easy", "ExpertPlus"], ["Hard"]]);
  equal(info._difficultyBeatmapSets[0]._customData, { _characteristicLabel: "L", _characteristicIconImageFilename: "p.png" });
  equal(info._difficultyBeatmapSets[0]._difficultyBeatmaps[0]._customData, { _difficultyLabel: "Hi", _colorLeft: { r: 1, g: 0, b: 0 } });
  equal(info._customData._contributors[0], { _role: "r", _name: "n", _iconPath: "i.png" });
  equal(info._customData._contributors[1], { _role: "Mapper (Expert+)", _name: "Ann", _iconPath: "" });
  equal(parse(v3.get("EasyStandard.dat")).bpmEvents, [{ b: 0, m: 120 }, { b: 10, m: 240 }]);
  equal(parse(v3.get("EasyStandard.dat")).customData, { time: 12, bookmarks: [{ b: 24, n: "Intro", c: [1, 0, 0, 1] }, { b: 90, n: "Verse", c: [1, 0, 0, 1] }], bookmarksUseOfficialBpmEvents: true });
  equal([...v3.keys()].sort(), ["autosaves/1/Bookmarks/ChroMapper.StandardEasy.bookmarks.dat", "BPMInfo.dat", "EasyStandard.dat", "ExpertPlusStandard.dat", "Hard360Degree.dat", "Info.dat", "song.egg", "é.txt"].sort());

  const again = open(v3);
  equal(again.direction, "v3-v4");
  equal(again.names, ["Ann", "Bob", "Cy", "n", "Dee"]);
  equal(again.diffs[0].options, ["keep", "convert"]);
  const everything = Object.fromEntries(again.diffs.map((d) => [d.id, { mode: "convert", mappers: ["Me"], lighters: ["You", "you"] }]));
  const v4 = again.build({ lufs: -5, tag: true, diffs: everything });
  const info4 = parse(v4.get("Info.dat"));
  equal(info4.difficultyBeatmaps[0].beatmapAuthors, { mappers: ["Me"], lighters: ["You"] });
  equal(info4.song.subTitle, "B (v4)");
  equal(info4.customData.characteristicData, V4_INFO.customData.characteristicData);
  equal(new Set(info4.difficultyBeatmaps.map((d) => d.lightshowDataFilename)).size, 1);
  equal(parse(v4.get("EasyStandard.beatmap.dat")), { ...beatmap, customData: { time: 12 } });
  equal(parse(v4.get("Bookmarks/ChroMapper.StandardEasy.bookmarks.dat")), { name: "ChroMapper", characteristic: "Standard", difficulty: "Easy", color: "FF0000", bookmarks: [{ beat: 24, label: "Intro", text: "Intro" }, { beat: 90, label: "Verse", text: "Verse" }] });
  equal(parse(v4.get("AudioData.dat")).bpmData, [{ si: 0, ei: 220500, sb: 0, eb: 10 }, { si: 220500, ei: 441000, sb: 10, eb: 30 }]);

  const kept = parse(again.build({ diffs: {} }).get("Info.dat")).difficultyBeatmaps[0];
  equal([kept.beatmapDataFilename, kept.lightshowDataFilename], ["EasyStandard.dat", "Lightshow.dat"]);
});

Deno.test("a difficulty with its own BPM changes stays a v3 file", () => {
  const diff = (m) => encode({ version: "3.3.0", bpmEvents: [{ b: 0, m }], colorNotes: [{ b: 1 }] });
  const job = open(new Map([
    ["info.dat", encode({ _version: "2.1.0", _beatsPerMinute: 100, _difficultyBeatmapSets: [{ _beatmapCharacteristicName: "Standard", _difficultyBeatmaps: ["Easy", "Normal", "Hard"].map((d) => ({ _difficulty: d, _beatmapFilename: `${d}.dat` })) }] })],
    ["Easy.dat", diff(90)], ["Normal.dat", diff(100)], ["Hard.dat", diff(100)],
  ]));
  equal(job.diffs.map((d) => d.options), [["keep"], ["convert"], ["convert"]]);
});
