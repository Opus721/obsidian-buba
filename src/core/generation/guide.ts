// The generation passport guide for agents, answered by `buba:passport-help`: how to record what made a file,
// so that an agent on any computer with Buba finds the format from the command list alone. Kinds, roles,
// parameter keys and limits come from the code that checks a passport, so the guide cannot drift from it.
// English, like every command answer.
import { INBOX_DIR, INBOX_WAIT_MS, REJECTED_DIR, REQUEST_MAX_BYTES } from '../inbox/request.ts';
import {
  HIDDEN_MAX,
  KNOWN_ROLES,
  LINE_MAX,
  PARAM_VALUE_MAX,
  REFS_MAX,
  SHOWN_MAX,
  TEXT_MAX,
} from '../storage/passport.ts';
import { WORK_BY_MAX, WORK_TEXT_MAX } from '../storage/work.ts';
import { KINDS, PARAM_KEYS } from './params.ts';
import { LEAD_ROLES } from './refs.ts';

const list = (items: readonly string[]): string => items.map((item) => `\`${item}\``).join(', ');
const kb = (bytes: number): string => `${bytes / 1024} KB`;

/** The guide as Markdown. */
export function passportGuide(): string {
  return `# Buba generation passport

A passport records what made a file in the vault: model, provider, prompt, references, parameters, cost. Buba
shows it in the file panel under "Generation", and another agent can read it back to repeat the generation.
Write one every time you save a generated file into the vault.

## Steps

1. Save the result into the vault.
2. Save every reference as a file in the vault too (download pictures from the web or the chat first). A reference
   outside the vault is refused.
3. Write the passport as a request file, never as JSON on the command line:
   - Save \`{"path": "<result>", "passport": {...}}\` to \`<vault folder>/${INBOX_DIR}/<new name>.json.tmp\`: the vault
     folder is the one that holds \`.obsidian\`; create the \`inbox\` folder if it is missing. A new Latin name without
     spaces every time. \`path\` and the reference paths go from the vault root, with \`/\`.
   - Write UTF-8 (a BOM is fine). Python: \`open(file, 'w', encoding='utf-8')\` with \`json.dump\`. Windows PowerShell 5:
     \`ConvertTo-Json -Depth 10 | Set-Content -Encoding UTF8\`, never \`>\` or \`Out-File\`.
   - Run \`obsidian buba:passport file=${INBOX_DIR}/<new name>.json.tmp\`, the path from the vault root, not a full disk
     path. Add \`canvas=<board.canvas>\` to also put the result card on a board. The answer is the result: on
     \`ok: true\` the request file is gone and \`missing\` is empty; on a refusal the file stays, fix it and run again.
   - Without the command line: rename the file to \`<new name>.json\`. Buba takes it within a few seconds and deletes
     it; a refused one moves to \`${REJECTED_DIR}/\` next to \`<name>.reason.txt\`. A request waits up to
     ${INBOX_WAIT_MS / 86_400_000} days for its files to arrive by sync. Never pass a \`.json\` request to the
     command: the inbox takes it on its own first.
   - Over ${kb(REQUEST_MAX_BYTES)} a request is not read.
4. Check: \`obsidian buba:passport-get path=<result>\` returns the passport, and none of its \`refs\` has
   \`missing: true\`.

Never put long text into a command line value: on Windows Obsidian's own command line drops an argument
(\`name=value\` together) over 4095 bytes of UTF-8 (about 2000 Cyrillic letters), Obsidian shows "A JavaScript error occurred in the main process" and nothing
is written.

To replace a passport, write it again. To remove one: \`obsidian buba:passport path=<result> clear=true\`, or a
request with \`"passport": null\`.

A refusal writes nothing: \`not-in-inbox\` (\`file=\` is not \`${INBOX_DIR}/<name>.json.tmp\` from the vault root),
\`not-found\` (the request file or the result is missing; the message names it), \`bad-path\` (a path with \`\\\`, a
drive letter or \`..\`), \`ref-not-found\` (\`data.missing\` lists the references not in the vault), \`invalid\`
(\`data\` names the field and the reason), \`too-large\` (a passport over ${kb(LINE_MAX)}), \`bad-json\`, \`bad-query\`
(a wrong mix of flags or a request of another kind). Fix it and repeat.

## Passport

\`\`\`json
{
  "kind": "video",
  "model": "Seedance 2.0",
  "provider": "fal.ai",
  "createdAt": "2026-10-23T08:00:00.000Z",
  "by": "Claude",
  "prompt": "The courier from @Image1 runs through the parking lot of @Video1",
  "refs": [
    { "path": "References/courier.png", "role": "image" },
    { "path": "References/parking.mp4", "role": "video" }
  ],
  "params": { "aspectRatio": "16:9", "resolution": "480p", "duration": 5, "seed": 1234 },
  "shown": [{ "label": "Camera", "value": "dolly in" }],
  "cost": { "amount": 0.35, "unit": "usd" },
  "hidden": { "providerJobId": "<job id>", "modelId": "<API model name>" }
}
\`\`\`

- Required: \`kind\`, \`model\`, \`provider\`, \`createdAt\`. Everything else only if you know it; never invent.
- \`kind\`: ${list(KINDS)}. Another short Latin word is shown as written.
- \`model\`, \`provider\`: the names a person uses, such as "Nano Banana Pro" and "Replicate".
- \`createdAt\`: ISO time or milliseconds, years 0000-9999. \`by\`: who made it, such as your name.
- \`prompt\`, \`negativePrompt\`, \`lyrics\`: the text exactly as sent, up to ${TEXT_MAX} characters each.
- \`refs\`: up to ${REFS_MAX}, in the order the model got them. Roles: ${list(KNOWN_ROLES)}; another role is shown
  as written. References with the roles ${list(LEAD_ROLES)} get no number. The others are numbered by file type in
  \`refs\` order: \`@Image1\`, \`@Image2\`, \`@Video1\`, \`@Audio1\`. So with a \`source\` picture and an \`image\`
  picture, the \`image\` one is \`@Image1\`. Buba turns these tags in the prompt into links to the files; keep them as
  sent. If the prompt calls a reference by another word, a numberless one too, put that word in its \`token\`.
- \`params\`: every generation setting, the seed included. Keys with a label in the panel: ${list(PARAM_KEYS)};
  other keys are shown as written. Values are text, numbers or true/false, up to ${PARAM_VALUE_MAX} characters.
  An integer over 9007199254740991 goes as text: \`"seed": "18446744073709551615"\`.
- \`shown\`: up to ${SHOWN_MAX} more label and value pairs for the panel.
- \`cost\`: \`unit\` is \`usd\`, \`credits\`, \`tokens\` or a short word.
- \`hidden\`: service ids only (job id, request id, API model name), up to ${kb(HIDDEN_MAX)} as JSON. Never shown in
  the panel; \`buba:passport-get\` and "Copy for agent" give it back. No keys or secrets here or anywhere.

## Reading

\`obsidian buba:passport-get path=<file>\` returns the passport with the current paths of its references and
\`missing: true\` on a reference no longer in the vault, plus \`usedIn\`: the files made from this one.

## Work log: anything else you did to a file

A passport is only for a generation. When you do other work on a file in the vault, such as fitting, a retouch, a
crop or an upscale with a local tool, add a note to its work log instead: one free text of what you did and with
what, up to ${WORK_TEXT_MAX} characters, and your name in \`by\` (one line, up to ${WORK_BY_MAX}). Notes pile up, newest on top in the file panel under
"Agent work", and travel with the file; the next agent reads them in \`buba:info\` (\`work\`).

- Command line, for a note of a line or two: \`obsidian buba:work path=<file> text='<what you did>' by=<your name>\`;
  \`delete=<id>\` removes a note.
- A longer note, or without the command line: save
  \`{"kind": "work", "path": "<file>", "text": "<what you did>", "by": "<your name>"}\` to
  \`<vault folder>/${INBOX_DIR}/<new name>.json.tmp\` as UTF-8, as for a passport, then rename it to \`<new name>.json\`.
  Buba takes it within a few seconds; \`buba:passport file=\` does not take work notes. Check with
  \`obsidian buba:info path=<file>\` (\`work\`).
  Give every request a new file name: a request with the same name, file and text is the same note, so it is taken
  once and a note deleted in Buba is not written again.
`;
}
