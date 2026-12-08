# Device and agent media ports

This module implements consent-bound media transfers. Main registration, capability advertisement, pairing, config writes,
normal row mutations and operation ACKs belong to the host integration. Importing these ports grants no access. Missing capabilities,
acknowledged consent, verified status, filesystem adapter or source provenance must keep the relevant operation off.

`access.ts` exports `MediaRuntimeSnapshot`, `MediaRuntimePort` and `MediaAccess`. The normal verified connection
supplies the exact pair, space, epoch, config ACK, signed limits and negotiated capabilities. A generation must change
whenever that context changes, even if it subsequently changes back. Device grants also require the actual current
local policy. Positive grants require all five ACK fields to match. Local revocation stops immediately offline; an
old negative ACK does not confirm a newer revocation. The host publishes control through the existing config exchange.

`sources.ts` reads native Files fields, comment.files and direct native Markdown image tokens of this row only. It neither
traverses note links nor renders HTML/code, loads URLs or decodes images. Other-base files are held. Inline text is
agent-writable, so a link alone cannot authorize reading a local file: `MediaSourceLinks` must confirm an independently
established, version-bound local binding, own attachment or authorized stable ref. Its synchronous `current` fence
must also remain true. Missing or ambiguous proof gives a held access state and preserves the link text. The normal
applier/observer owns provenance and carry-forward across its verified preimages; a current text hash alone is not
proof. Field/comment native relations remain subject to current row ownership and transfer permission.

The sixth constructor port is `MediaInlineCache` (`inline-native.ts`), a same-file `{path,raw,cache}` snapshot from the
normal metadata observer's native `changed(file,data,cache)` event. The full raw source, individual original ranges,
resolved targets and reference definitions are checked against the actual current row read. `getFileCache(file)`
alone cannot prove its source revision. Missing/stale/foreign cache means no inline source. This parser input and
`MediaSourceLinks` authorization are separate requirements. The pure CommonMark implementation and comparison
fixtures remain in `inline-parser.ts` for CLI/Node use; the device source adapter does not import that parser graph.

`engine.ts` exports `MediaTransfers`. `put` validates the original and uses existing signed media begin/chunk/commit
routes. The full manifest participates in retry identity, including name and original registered MIME (`image/apng`
stays `image/apng`). `reference` looks up an authorized local ready mapping bound to the actual native file revision;
it never probes the relay by an arbitrary file hash. `get` reauthorizes its ref, verifies every chunk and whole
original, then safely materializes it. `observeDiscovery` feeds structured pending/unsupported/error states to
`FileTransferStates`; all bytes sent is not server commit.

For typed image operations, `prepareOperation` only stages verified bounded chunks. A successful result contains
`prepared.current`, `prepared.commit(externalCheck)`, `prepared.verify(externalCheck)`, `prepared.verifyExisting(externalCheck)` and `prepared.rollback`. The external synchronous fence **throws**
on a stale raw row, target, operation, generation or permission. The device calls commit only after its normal v2 authorizer
and row CAS preflight. `verify` requires a successful commit and freshly rereads the actual published path through a bounded reader,
checks its exact byte length and SHA against the immutable manifest, and rechecks the authorization and external fence after every await.
The prepared object pins one canonical destination directory/path. Every fence refuses a changed destination; materialization uses
that pinned directory and its returned path must match exactly. Verification and returned results never silently relocate to a second
lookup or authenticate a different path. Its `{path,ref,sha256}` result is an observation, not a reusable physical lease. `current()` remains a synchronous authorization fence only.
The native writer calls verify immediately before its CAS/mutation and again after visible completion and actual attachment reread;
only matching attachment, original SHA, target and current authorization can lead to durable observer/log receipt and ACK.
An earlier successful commit, read, digest or receipt intent does not replace those fresh checks. Changed/missing bytes conflict;
verification never repairs or overwrites a manual edit. Restart creates a fresh staged object and repeats the same checks.
A trusted canonical comment-slot alias needs exact scoped proof from the host's current authenticated operation/recovery context and
the independent durable local comment binding, including the exact OID, comment.first, refId and original SHA. Input words or another
operation/comment never supply proof. Alias acceptance is restricted to this prepared OID's `comment-op:<oid>` → `comment:<first>`.
The ordinary signed manifest, top-level transfer result, cache/ref and routing retain the actual canonical slot. Only `PreparedMedia.ref`
and its commit/verify/verifyExisting result ref expose the proven originating operation slot for normal G0/writer validation. The proof is
rechecked before construction and at every subsequent fence; losing it stops the operation. No alias is inferred from a matching label.
For recovery of an independently persisted writer OID/target/journal intent, `verifyExisting(externalCheck)` performs the same fresh
pinned-path length/SHA and authorization checks without requiring this object's commit. It never calls materialize, repairs a missing
file, or writes/drops transfer checkpoints. It does not mark publication successful or authorize a mutation/receipt by itself. Missing or
changed owner bytes conflict and remain untouched. The ordinary `prepareOperation` constructor still stages remote chunks/cache;
`verifyExisting` itself is the read-only physical step. Recovery must never call commit to obtain a read witness for an already recorded action.
Rollback deletes only the operation's staged cache. A binary already published before a later row CAS failure remains
an orphan under the immutable-publication contract and is never blindly deleted or replaced on retry.

`filesystem.ts` takes native filesystem/path ports. `NativeMediaFiles` checks rooted real paths, symlinks/junctions,
bounded reads, SHA and current file identity. It publishes via exclusive temporary file, fsync and atomic no-replace
hardlink. Identical bytes may be reused; changed or foreign destination files are preserved. The host must provide
these primitives (otherwise keep materialization unavailable); a mobile adapter must not emulate no-replace with
an unsafe overwriting write.
`DataAdapterMediaReader` uses only the real public `stat`/`readBinary` API available on desktop and mobile, through an optional same-vault
`verificationReader` port. It checks the known manifest bound before reading and returned length/metadata afterward; the engine hashes
those actual returned bytes. It invents no inode, synchronous revision, lock, no-replace primitive or mobile writer support. DataAdapter
returns an entire ArrayBuffer: a concurrent growth can still allocate above the preflight stat bound before the returned length is refused.
Neither this API nor a Node file handle provides a transaction joining the binary pathname to an independent text-row CAS. A late external
replacement can leave an unconfirmed text edit or binary orphan; the writer must keep its durable intent pending and withhold receipt/ACK
unless post-mutation rereads prove visible completion. Recovery rereads current state and preserves manual edits. Missing safe publication
or native row writer capability remains unsupported/held; the reader alone never advertises images-v1 operation support.
Binary preimages never go through `Backups.keepText`, which is for row text only.

`checkpoints.ts` is the bounded IndexedDB port. Finished uploads can be reconstructed from their stable begin idem;
pending/staged work is retained under bounded record/chunk budgets. Revocation/reconciliation clears only this
module's stale cache. Final user binaries are not cache entries and are not automatically removed.

## Agent client

The standalone agent client reads the existing signed `/<space>/v1/call/bases` projection. It requires global
negotiated capabilities separately from the per-base acknowledged media descriptor. The ordinary CLI registers
`image-put`/`image-get`, composing its existing handlers. A byte-only put returns
an actual committed ref and never creates an operation. An attach intent requires a stable idem and strict
`ImageTarget`, derives its slot/OID through `core/link/image-command.ts`, and durably checkpoints the intent before
upload. After byte commit it calls the closed existing signed endpoint `/<space>/v1/call/image-link` with exactly
`{base,row,ref,target,idem,newComment?}`. Both `images-v1` and `op-v2` are required. Success returns queued OID, never
applied. Lost answers and restart resume the same intent; a changed intent under the same idem conflicts. Image-get
queues no action. Files are explicitly selected rooted local paths, never arbitrary URL downloads.

`SqliteMediaCheckpoints` uses Node's built-in SQLite through the same scoped port, with full synchronous transactions
and bounded state. The host must give it an explicit private cache root outside the vault/Sync. It stores no private keys;
the existing signed client owns keys in memory. Unknown existing cache markers/databases are preserved. Transport
uses the existing signer/retry loop and closed operation/media/attachment allowlists, not a second signer or service.

Queued operations and completed transfers are distinct from an applied Obsidian row mutation. The native host
keeps its normal lease, authorization, durable ledger and acknowledgement checks; a transport response never
substitutes for those checks. The standalone client ships only licence notices of packages whose bytes occur in
that artifact, without importing browser IndexedDB or Markdown runtimes into its media path.
