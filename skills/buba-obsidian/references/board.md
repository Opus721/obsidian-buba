# The board: kits, results and names

Open this when you put a generation kit, a result or a comparison on a `.canvas` board, or write the board file. These are the owner's standing rules for generation boards (2026-11). A project may add its own; they win where they differ.

## What the owner looks at

The board is where the owner sees what goes into a generation and what came out. Prompts, passports and kits live there, not in the chat: in the chat write one line about what changed on the board and where (board, group, next to what), with a comparison picture if one helps. Never paste the prompt itself into the chat.

## A generation kit

Before a generation, the kit is on the board as one group, so it is clear what will go into the model:

- group label in the owner's language: `<subject> · IN GENERATION vN — <model> · <provider> · <resolution> · <aspect> · <duration> · <state>` (in Russian `Белка · В ГЕНЕРАЦИЮ v7 — Seedance 2.5 · Kie · 480p · 1:1 · 5 с · ждёт запуска`); the state is one of: waiting for launch, running, done, rejected (with the reason in a word or two);
- inside: the input cards in the order the model gets them, each named for its tag (`@Image1 — peeks out`), and one text card with the prompt exactly as it will be sent, headed by version, model, provider, parameters and price;
- a new version is a new group `vN+1` in the subject's row, to the right of the last version, never below it; the previous one stays as it was, with its state updated;
- when the prompt changes before launch, edit that prompt card; do not add a second one;
- a launch that is blocked or not paid for still gets its kit on the board, with the state "waiting for launch"; the result and its passport follow the moment it arrives.

References for a subject are a group of their own, so it is visible what each subject is generated from.

## Results

- The result goes into its kit group, below or to the right of the inputs, as soon as the file exists, with its passport written in the same step (`SKILL.md` → "Rule: no generation without a passport").
- **New versions always go to the right of the last one, in the row of that subject, never below.** Each subject has one row on the board and it reads left to right, oldest to newest; a version put below breaks the order and the owner cannot tell what is where. Do not move existing cards; if there is no room, widen the subject's group to the right rather than shifting neighbours or starting a new line.
- Do not edit or delete the owner's text cards, comments or half-written notes, and do not touch other subjects' groups.
- Rejected results stay, under a small group or label that says rejected and why.
- A video checked by a script before showing (stutter, duplicate frames) carries the outcome in its kit card, not only in the chat.

## Files and names

- Every file shown on the board has a unique name that says what it is: version, step, the gist, model and parameters where useful: `v7 · calm A — mouth closed.png`, `video v5 · Seedance 2.5 · 480p 5 s — test.mp4`, variants as A, B, C. The owner picks cards from a screenshot: three cards called `01.png` make the choice ambiguous. Rename service outputs (hash names, `01.png`, a provider's job folder) before they go on the board and before the passport is written.
- Outputs go next to their inputs, in the subject's version folder; the request you sent (`request.json`) goes there too.
- Never overwrite or rename files that are not yours (the client's originals): make new files with a new version.
- A prompt that has been superseded is marked as such in its file name or card, so nobody launches the old one.

## Writing the board

A `.canvas` file is JSON: `nodes` (`text`, `file`, `group`, `link`) and `edges`. Ways to change it, safest first:

1. **A result card:** the `canvas` field of the passport request (`inbox.md`) or `canvas=` of `buba:passport`, or `buba:canvas-add`. Buba writes an open board through its view and a closed one through Obsidian, and keeps the old text in its action journal. It places the card to the right of the board, not into a group.
2. **A direct write of the file**, for kits, groups, text cards and moving your own new cards into place, **only into a closed board.** Check first: `.obsidian/workspace.json` lists open tabs, a leaf with `"type": "canvas"` and this `file` means it is open. Obsidian writes its own copy of an open board back over the file, and your change is lost without an error. If the board is open, put result cards in by way 1 and ask the owner to close the board for a moment for the rest.
   - Read the file, change it and write it back in one go, right away; never write a copy you read earlier.
   - Add nodes with new unique ids; change only nodes you added; never rewrite or drop others.
   - Write to `<board>.canvas.tmp` and rename over the board, keeping UTF-8 and valid JSON.
   - About 5 seconds later read the board again and check that your nodes are there and that the node count did not drop. If they are gone, the board was opened meanwhile: tell the owner it needs to be closed for a moment, then write again.

`board.json` of Buba for Eagle is a different product with its own rules; nothing here applies to it.
