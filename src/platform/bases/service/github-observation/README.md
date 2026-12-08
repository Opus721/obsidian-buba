# Causal GitHub status observations

These device-local ports track trusted status changes without treating an unknown change as a manual edit.
Importing this module grants no capability, write permission or acknowledgement. Current pairing, supported
row format, complete history and an independently verified service snapshot are required.

## Composition

`DeviceObservationStore` owns durable IndexedDB state. `vaultObservationSource` reads the normal watched row
store, raw history, current paired context and the final synchronous format barrier. `GitHubObservationController`
coordinates classification; `GitHubRowHistoryBridge` attaches it to the normal history path.

A raw-history read flushes pending work, reports held/in-flight uncertainty and returns every original UTF-8
part with exact byte counts and a final newline. Unknown or broken records are not silently filtered. The host
increments history generation for every part create/modify/delete/rename, including another device's changes.
After each await, row/context/history and durable observation generations are checked again.

Paired context supplies the current key, scoped archive of older keys, independent service value/anchor/epoch
and an opaque generation token. Receipts and proofs cannot create that trust context. Missing keys, incomplete
history, unknown context or a null initial anchor keep observations pending. Scope contains only the expected
origin/space/base/row/field identity; unrelated payload extensions are not copied into it.

## Durability and uncertainty

Tracking identity remains stable while pairing or evidence is temporarily unavailable. A resolver's `null`
means an untracked row, not missing evidence. Protected rows without a trustworthy binding use an unbound
scope and the same FIFO/generation/budget rules. They do not emit generic external changes or forbid manual
editing. Unbound evidence remains pending after pairing or restart; reclassification from quarantine to a
bound scope requires independent complete history and a committed snapshot and is not inferred automatically.

Metadata observations are frozen before quiet-time. A successful native write is marked separately; an
optimistic cache does not prove a manual edit. Confirmed prefixes and signed own chains may explain an earlier
intermediate step. Cache-only ABA remains unknown, and observed A-to-C followed by C-to-A is not collapsed.

IndexedDB retains baseline, consumed receipt, last actual metadata, monotonic generation and FIFO. A write-ahead
scope marker makes interrupted or failed persistence unknown after restart. Memory fallback cannot grant
permission. Limits are 256 events / 1 MiB per row and 32 MiB logical state; overflow is a durable unknown latch
without expiry or deletion of prior evidence.

Cross-window version handoff closes older witnesses before a real write. Reopening does not revive an old
connection token. Stable reads do not advance versions. Each producer has its own write-ahead scope channel;
a successful peer write cannot erase a failed/crashed producer's evidence. At most 256 channels remain open.

Frontiers are verified original UTF-8 prefix bytes/hashes, not device clocks. A new own receipt requires its
exact value chain after that frontier. Baseline creation needs complete history, the checked proof chain,
matching source/service anchors, the independently current service snapshot, actual row/FIFO projection and
unchanged generations. The baseline is committed before readiness; bootstrap itself grants no ACK.

Confirmed external changes produce normal history and a row-wide pause. Role-field/configuration changes do
not erase that pause. Observers create neither owner acceptance nor skipped operations. External appends use a
stable observation ID; another record with that ID and different bytes is a conflict, not deduplication.

## Trust archive and native writes

`DeviceGitHubProofKeys` reuses the paired link client. Requested fingerprints are divided exactly into checked
keys and missing keys; only a verified response and durable read-back create a scoped archive. It is bounded
and tied to current origin/space/pin. Unknown cache versions remain untouched. A fingerprint from a proof is a
request hint, never a trusted key. Pair/pin/generation changes invalidate older in-flight responses.

`prepare(scope)` returns pending(reason) or ready(token,anchor,paused). `current(token)` validates a snapshot;
`canCommit(token)` also requires the independent current epoch and no manual pause. Tokens cannot move to
another controller instance or survive restart. A separate visibility/redaction/status-wire guard still applies.

After a guarded native value/format/receipt mutation, `appliedGitHub` checks the exact authorized payload,
current epoch/context, actual value, matching receipt/hash and the final synchronous format barrier before
queueing its one append. Every existing record with the same operation ID must match. The host then flushes
the proof history, drains durable observations and rechecks current state before acknowledging the operation.
Unknown state waits without skip/ACK or a fabricated manual pause. Ordinary external writes retain their
original current-state callback through the native awaits and reclassify if independent history arrived.

### A crash between the native write and its journal

Only a connection that negotiated `github-history-witness-v1` uses the recovery path. After ordinary positive
authorization, the existing device-local record reserves the exact signed operation, issuance, original
`at/dev/by` line bytes, before-value/receipt, baseline, raw history prefixes, pin and a nonce. Its domain-separated
SHA-256 is saved and read back before all ordinary first-write gates are repeated. The single guarded native
CAS writes the value and a checked `{v:2,receipt:<v1>,writer:{dev,intentSha256}}` container together. Existing row4
format is retained. The immutable intent is private local data; neither the wire nor another synced vault file
contains it. At most 256 active intents share the ordinary 1 MiB row / 32 MiB total budgets; an individual intent
is at most 256 KiB. A conflicting reservation is retained pending rather than replaced or evicted.

Startup and the normal upload cycle scan these retained intents. A preimage gets no recovery write grant: it
can resume only through fresh ordinary delivery and authorization. An exact own postimage may obtain a fresh
read-only journal witness from the service even while ordinary row-status is unknown. Local proof, actual
writer/container, baseline/FIFO, unchanged prefixes, current pair/pin/epoch, policy/configuration, repository
and every final generation fence must still agree. Normal and recovered appends share the same cross-window
device mutex; only the reserved bytes enter the original logical device's normal journal. Missing or legacy
authorship, another writer, manual ABA, unknown evidence or revoked authority preserves pending data.

Journal recovery changes no frontmatter and creates no operation grant, skip or ACK. After durable publication,
fresh ordinary row-status/repository reads and the existing full completion checks rebuild a completion-only
report from the original issued intent. The applier uses its ordinary snapshot/history/terminal-ACK path and
can rebuild a stale report after reconnect. Only the service's accepted signed ACK response retires the local
intent; a lost response leaves it available for retry. The marker remains untouched. Legacy peers without
the negotiated capability retain the old path; an old receipt with missing original history is never invented.

### Observations recorded before pairing

When a protected row is seen before its service and space can be verified, the device keeps the observations in order under the base, row and field IDs. Editing remains available. On pairing, the device checks the whole sequence against the original history, trusted signatures, current row value and independently committed service anchor. A single transaction compares both generations, saves the verified baseline and retires the unbound sequence. A failed check or interrupted transaction preserves the original sequence for retry.

Each observed edit must match a distinct event in its journal order. Two events cannot explain four edits even if the values repeat. Re-reading the same terminal value during pairing may be reconciled when it is a metadata read without an authored transition. Missing history, unverifiable order or ambiguous origins leave the observations pending. Restoring the complete history and refreshing the connection allows the device to check again.

The device records which events it has already used. Within an unresolved sequence, append position establishes order in an individual writer's journal. After a complete checkpoint, a fresh edit from another device may advance the row. Records are bounded to 256 observations and 1 MiB per row, and 32 MiB in total. Overflow or uncertain persistence retains an unknown state across restarts.
