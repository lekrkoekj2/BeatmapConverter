# BeatConverter

A website that converts Beat Saber maps from v4 to v3 and from v3 to v4. It detects the direction from the map's `Info.dat`. Everything happens in the browser: maps aren't uploaded anywhere.

## Hosting on GitHub Pages

There's nothing to build. Push this folder to a repository, then go to **Settings → Pages** and deploy from the `main` branch, folder `/ (root)`.

To try it locally it needs a web server, because browsers don't load modules from `file://`. For example: `deno run --allow-net --allow-read jsr:@std/http/file-server`.

## What gets converted

| | v3 | v4 |
| - | - | - |
| `Info.dat` | 2.1.0 | 4.0.1 |
| Difficulties | 3.3.0 | beatmap 4.1.0 + lightshow 4.0.0 |
| BPM and audio | `bpmEvents` + `BPMInfo.dat` 2.0.0 | `AudioData.dat` 4.0.0 |

v2 difficulties in a v3 map are converted to v4 as well. The v4 files need Beat Saber 1.40.0 or newer.

**v3 doesn't have:** NJS changes, light easings other than linear, objects with different rotations on the same beat, loudness (LUFS), a separate preview song, mappers and lighters per difficulty, and color schemes for only the notes or only the lights.

**v4 doesn't have:** song time offset, shuffle, colors above 100%, fractional lane rotations, different colors for bookmarks, and BPM changes per difficulty.

The page only mentions the ones that a map really uses.

## Chroma and Noodle Extensions

These mods read their data from v2 and v3 difficulty files, not from v4 ones. A v4 `Info.dat` can point to v3 files though, so by default a difficulty with mod data stays a v3 file inside the v4 map and keeps working. You can choose to convert it anyway: the data is then copied to the v4 objects, but the mods ignore it.

Mod info in `Info.dat` (difficulty labels, SongCore colors, requirements, contributors, characteristic icons) is converted both ways.

## Tests

`deno test --allow-read tests`
