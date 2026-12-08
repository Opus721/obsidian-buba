# Passport through the inbox, without the command line

Open this when you reach the vault as a folder and cannot run `obsidian`. Checked against the code of Buba 1.2.1 and `main` on 2026-11-04; `obsidian buba:passport-help` of the installed build wins where it differs.

## Request

One file per result, directly in `__buba-data/inbox/` (not in a subfolder), name ending in `.json`:

```json
{
  "path": "Project/animals/v02/video v7 · Seedance 2.5 · 480p 5 s.mp4",
  "canvas": "Project/Animation — iterations.canvas",
  "passport": {
    "kind": "video",
    "model": "Seedance 2.5",
    "provider": "Kie",
    "createdAt": "2026-11-04T07:00:00.000Z",
    "by": "Claude",
    "prompt": "<the prompt exactly as sent>",
    "refs": [
      { "path": "Project/animals/v02/@Image1 — peeks out.png", "role": "image" },
      { "path": "Project/animals/v02/@Image2 — calm.png", "role": "image" }
    ],
    "params": { "aspectRatio": "1:1", "resolution": "480p", "duration": 5, "fps": 24, "seed": 1234 },
    "shown": [{ "label": "Iteration", "value": "v7 · STYLE" }],
    "cost": { "amount": 0.7, "unit": "usd" },
    "hidden": { "providerJobId": "<job id>", "modelId": "<API model name>" }
  }
}
```

- Paths are from the vault root, with `/`, no leading `/`, no drive letter, nothing inside `__buba-data`.
- `canvas` is optional: Buba also puts the result card on that board, to the right of what is there, once (a card already on the board is not added again). It cannot choose a group or a position: move the card yourself afterwards (`board.md`), or leave it to the owner.
- `"passport": null` removes the passport. Writing again replaces it.
- Required: `kind`, `model`, `provider`, `createdAt`. The rest only if known, and known means taken from the request you sent and the answer you got.

**Write atomically:** write `<name>.json.tmp`, then rename it to `<name>.json` (`mv`, `os.replace`). Buba never reads `.tmp`, takes a request about 2 seconds after its last change, and at Obsidian start. While Obsidian is closed requests wait.

## Outcome

| what you see | meaning |
| --- | --- |
| the request file is gone, and `__buba-data/<device>-<YYYY-MM>.jsonl` has a line with `"op":"gen.set"` and this `path` | written |
| the request moved to `__buba-data/inbox/rejected/<name>.json` with `<name>.reason.txt` | refused, nothing written: read the reason, fix, send a new request |
| the request still lies in the inbox after ~10 seconds with Obsidian open | waiting without a word: the result, a reference or the board is not in the vault (a typo in a path, a file still syncing) or the vault is still opening. After 7 days it is refused with "Waited a week". Check every path |
| a request with an unknown `kind` (`work` on Buba 1.2.1) | lies there forever, no refusal: the build does not know this kind |

Do not report a passport as written until the first row is true.

## Limits

A value over its limit refuses the whole request (`invalid`, the field and the reason in `.reason.txt`).

| field | limit |
| --- | --- |
| request file | 512 KB, larger is refused unread |
| whole passport | 96 KB as a journal line |
| `kind` | up to 40 characters, `a-z 0-9 -` |
| `model`, `provider` | up to 200 characters |
| `by` | up to 100 |
| `prompt`, `negativePrompt`, `lyrics` | up to 20 000 each |
| `refs` | up to 100; `role` and `token` up to 40, `token` one word |
| `params` | up to 100 keys; a key up to 100 characters; a value text, number or true/false up to 200 characters (an object or array is turned into JSON and must fit 200 too, otherwise put it in `hidden`); an integer over 9007199254740991 goes as text |
| `shown` | up to 20 pairs; `label` up to 100, **`value` up to 200** |
| `cost.unit` | up to 20: `usd`, `credits`, `tokens` or a short word |
| `hidden` | up to 32 KB as JSON; ids only, never keys |

Control characters and text-direction characters are refused anywhere. A long explanation does not go into `shown`: split it into short pairs or put it in the kit card on the board.

## Kinds and roles

- `kind`: `image`, `video`, `audio`, `music`, `speech`, `sfx`, `3d`, `vector`, `upscale`, `remove-background`, `edit`, `expand`, `relight`, `lipsync`, `voice-change`, `other`; another short Latin word is shown as written. A fix of part of a picture or a picture made from others is `edit`; an upscale is `upscale`; a stitch, a retime, a dedup or an export is `edit` or `other`.
- `provider` for work on the owner's computer or in a script: `"local"`, with the tool or script name in `model` (`"Topaz Video"`, `"ffmpeg"`, `"After Effects"`, `"dedup.py"`). Not "локально", not "—".
- Roles: `image`, `video`, `audio`, `first-frame`, `last-frame`, `source`, `mask`, `style`, `voice`, `driving-audio`. `first-frame`, `last-frame`, `source` and `mask` get no number. The others are numbered by file type in `refs` order: `@Image1`, `@Image2`, `@Video1`, `@Audio1`. Keep `refs` in the order the model got them, so the numbers match the `@ImageN` tags in the prompt; Buba turns those tags into links to the files.
- A reference given as a bare path string gets the role `file`.

## Moving files

Buba keeps a passport on the file through renames made in Obsidian, and pairs most moves made outside it by the file's fingerprint, but not every one (a move in Windows Explorer can read as a delete and a new file). Give files their final names and folders before writing the passport; if you must move one later, check afterwards that the month log shows the passport on the new path, and write it again if not.
