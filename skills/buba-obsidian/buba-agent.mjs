#!/usr/bin/env node
// Buba agents' client: node buba-agent.mjs <operation> key=value… as=<role>
//                                                                                           
var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// ../../src/core/storage/types.ts
function isDeviceId(value) {
  return typeof value === "string" && /^[a-z0-9]{8}$/.test(value);
}
var JOURNAL_DIR, COVERS_DIR, COMMENT_KINDS;
var init_types = __esm({
  "../../src/core/storage/types.ts"() {
    "use strict";
    JOURNAL_DIR = "__buba-data";
    COVERS_DIR = `${JOURNAL_DIR}/covers`;
    COMMENT_KINDS = [
      "checkpoint",
      "verdict",
      "mergeProtocol",
      "testResult",
      "ownerWords",
      "ownerQuestion",
      "handoff",
      "note"
    ];
  }
});

// ../../src/core/link/sign.ts
function subtle() {
  const api = typeof crypto === "undefined" ? void 0 : crypto.subtle;
  if (!api) throw new Error("WebCrypto is not available here");
  return api;
}
function randomBytes(count) {
  return crypto.getRandomValues(new Uint8Array(count));
}
function utf8(text) {
  return new TextEncoder().encode(text);
}
function own(bytes) {
  return new Uint8Array(bytes);
}
function toHex(bytes) {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}
function toB64u(bytes) {
  let out = "";
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = bytes[i] << 16 | bytes[i + 1] << 8 | bytes[i + 2];
    out += B64U[n >> 18 & 63] + B64U[n >> 12 & 63] + B64U[n >> 6 & 63] + B64U[n & 63];
  }
  if (bytes.length - i === 1) {
    const n = bytes[i] << 16;
    out += B64U[n >> 18 & 63] + B64U[n >> 12 & 63];
  } else if (bytes.length - i === 2) {
    const n = bytes[i] << 16 | bytes[i + 1] << 8;
    out += B64U[n >> 18 & 63] + B64U[n >> 12 & 63] + B64U[n >> 6 & 63];
  }
  return out;
}
function fromB64u(text) {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor(text.length * 3 / 4));
  let value = 0;
  let bits = 0;
  let at = 0;
  for (const char of text) {
    value = value << 6 | B64U.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = value >> bits & 255;
      value &= (1 << bits) - 1;
    }
  }
  return value === 0 ? out : null;
}
function equalBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
function equalText(a, b) {
  return equalBytes(utf8(a), utf8(b));
}
async function sha256(bytes) {
  const data = typeof bytes === "string" ? utf8(bytes) : own(bytes);
  return new Uint8Array(await subtle().digest("SHA-256", data));
}
async function sha256Hex(body) {
  return toHex(await sha256(body));
}
function newNonce() {
  return toHex(randomBytes(NONCE_BYTES));
}
async function importPrivateKey(pkcs8) {
  try {
    return await subtle().importKey("pkcs8", own(pkcs8), KEY_ALGO, false, ["sign"]);
  } catch {
    return null;
  }
}
async function importPublicKey(text) {
  const der = fromB64u(text);
  if (!der || der.length === 0 || der.length > 256) return null;
  try {
    return await subtle().importKey("spki", der, KEY_ALGO, true, ["verify"]);
  } catch {
    return null;
  }
}
async function keyFingerprint(publicKey) {
  const key = await importPublicKey(publicKey);
  if (!key) return null;
  return toB64u(await sha256(new Uint8Array(await subtle().exportKey("spki", key))));
}
function checkedHead(parts) {
  const time = String(parts.time);
  if (!SIGNER.test(parts.id)) throw new RangeError("signer id must be d.<pair>, k.<key> or c.<code>");
  if (!METHOD.test(parts.method)) throw new RangeError("method must be upper-case letters");
  if (!PATH.test(parts.path)) throw new RangeError("path must start with / and hold printable ASCII only");
  if (!Number.isSafeInteger(parts.time) || !TIME.test(time)) throw new RangeError("time must be whole ms");
  if (!NONCE.test(parts.nonce)) throw new RangeError("nonce must be 32 hex characters");
  return [parts.id, parts.method, parts.path, time, parts.nonce];
}
function requestString(parts) {
  if (!HASH.test(parts.bodyHash)) throw new RangeError("body hash must be 64 hex characters");
  return [SIGN_VERSION, ...checkedHead(parts), parts.bodyHash].join("\n");
}
async function requestDigest(request) {
  return sha256Hex(requestString({ ...request, bodyHash: await sha256Hex(request.body) }));
}
async function requestHeadDigest(request) {
  return sha256Hex([HEAD_VERSION, ...checkedHead(request)].join("\n"));
}
function responseString(parts) {
  if (!Number.isInteger(parts.status) || parts.status < 100 || parts.status > 599)
    throw new RangeError("status must be an HTTP status");
  if (!NONCE.test(parts.nonce)) throw new RangeError("nonce must be 32 hex characters");
  if (!HASH.test(parts.request)) throw new RangeError("request digest must be 64 hex characters");
  if (!HASH.test(parts.bodyHash)) throw new RangeError("body hash must be 64 hex characters");
  return [SIGN_VERSION, String(parts.status), parts.nonce, parts.request, parts.bodyHash].join("\n");
}
async function signText(key, text) {
  return toB64u(new Uint8Array(await subtle().sign(SIGN_ALGO, key, utf8(text))));
}
async function verifyText(key, sig, text) {
  const raw = fromB64u(sig);
  if (!raw || raw.length !== SIG_BYTES) return false;
  try {
    return await subtle().verify(SIGN_ALGO, key, raw, utf8(text));
  } catch {
    return false;
  }
}
async function signRequest(key, request) {
  const nonce = request.nonce ?? newNonce();
  const text = requestString({
    ...request,
    nonce,
    bodyHash: await sha256Hex(request.body)
  });
  return {
    [HEADER.id]: request.id,
    [HEADER.time]: String(request.time),
    [HEADER.nonce]: nonce,
    [HEADER.sig]: await signText(key, text)
  };
}
function header(headers, name) {
  const want = name.toLowerCase();
  let found = null;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== want || value === void 0) continue;
    if (found !== null || typeof value !== "string") return null;
    found = value;
  }
  return found;
}
async function checkResponse(key, answer) {
  const sig = header(answer.headers, HEADER.sig);
  if (sig === null || !NONCE.test(answer.nonce) || !HASH.test(answer.request)) return false;
  if (!Number.isInteger(answer.status) || answer.status < 100 || answer.status > 599) return false;
  const text = responseString({
    status: answer.status,
    nonce: answer.nonce,
    request: answer.request,
    bodyHash: await sha256Hex(answer.body)
  });
  return verifyText(key, sig, text);
}
async function answerBinding(key, answer) {
  if (await checkResponse(key, answer)) return "request";
  if (answer.status >= 400 && await checkResponse(key, { ...answer, request: answer.head })) return "head";
  return false;
}
async function answerKey(headers, fingerprint) {
  const text = header(headers, HEADER.key);
  if (text === null) return "missing";
  const print = await keyFingerprint(text);
  if (!print || !equalText(print, fingerprint)) return "wrong";
  const key = await importPublicKey(text);
  return key ? { text, key } : "wrong";
}
function clockRefusal(json) {
  if (typeof json !== "object" || json === null || Array.isArray(json)) return null;
  const a = json;
  const error = a.error;
  if (a.ok !== false || typeof error !== "object" || error === null || error.code !== "unauthenticated")
    return null;
  if (a.why !== "clock") return null;
  return typeof a.now === "number" && Number.isSafeInteger(a.now) && a.now > 0 ? a.now : null;
}
var SIGN_VERSION, TIME_WINDOW_MS, HEADER, KEY_ALGO, SIGN_ALGO, SIG_BYTES, NONCE_BYTES, SIGNER, METHOD, PATH, TIME, NONCE, HASH, B64U, HEAD_VERSION;
var init_sign = __esm({
  "../../src/core/link/sign.ts"() {
    "use strict";
    SIGN_VERSION = "buba-v1";
    TIME_WINDOW_MS = 5 * 6e4;
    HEADER = {
      id: "X-Buba-Id",
      time: "X-Buba-Time",
      nonce: "X-Buba-Nonce",
      sig: "X-Buba-Sig",
      /** On every answer of the service: its public key, base64url of the SPKI DER (`answerKey`). */
      key: "X-Buba-Key"
    };
    KEY_ALGO = { name: "ECDSA", namedCurve: "P-256" };
    SIGN_ALGO = { name: "ECDSA", hash: "SHA-256" };
    SIG_BYTES = 64;
    NONCE_BYTES = 16;
    SIGNER = /^[dkc]\.[A-Za-z0-9_-]{1,64}$/;
    METHOD = /^[A-Z]{1,16}$/;
    PATH = /^\/[\x21-\x7e]*$/;
    TIME = /^(0|[1-9]\d{0,15})$/;
    NONCE = /^[0-9a-f]{32}$/;
    HASH = /^[0-9a-f]{64}$/;
    B64U = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    HEAD_VERSION = "buba-v1-head";
  }
});

// ../../src/core/link/pair-link.ts
function readServiceAddress(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1")) return null;
  if (url.username || url.password || url.search || url.hash || text.includes("?") || text.includes("#"))
    return null;
  const space = /^\/([^/]+)\/?$/.exec(url.pathname)?.[1];
  if (space === void 0 || !SPACE.test(space)) return null;
  return { url: `${url.origin}/${space}`, origin: url.origin, space };
}
var PAIR_CODE_MS, SPACE, SERVICE_ID;
var init_pair_link = __esm({
  "../../src/core/link/pair-link.ts"() {
    "use strict";
    init_types();
    init_sign();
    PAIR_CODE_MS = 10 * 6e4;
    SPACE = /^[a-z0-9][a-z0-9-]{0,31}$/;
    SERVICE_ID = /^[A-Za-z0-9_-]{8,64}$/;
  }
});

// ../../src/core/link/bundle.ts
function holdsAgentKey(text) {
  return BUNDLE_PATTERN.test(text) || text.includes(PKCS8_P256_START);
}
function isAgentRole(value) {
  return typeof value === "string" && AGENT_ROLES.includes(value);
}
function roleWrites(role) {
  return role !== "reader";
}
function parseBundle(text) {
  const line = (text ?? "").trim();
  if (!line) return { ok: false, error: "missing" };
  if (!line.startsWith(BUNDLE_PREFIX)) return { ok: false, error: "not-bundle" };
  const raw = fromB64u(line.slice(BUNDLE_PREFIX.length));
  let json;
  try {
    json = raw ? JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)) : null;
  } catch {
    json = null;
  }
  if (typeof json !== "object" || json === null || Array.isArray(json))
    return { ok: false, error: "not-bundle" };
  const body = json;
  const address = typeof body.u === "string" ? readServiceAddress(body.u) : null;
  if (!address) return { ok: false, error: "address" };
  if (typeof body.k !== "string" || !FINGERPRINT.test(body.k) || !fromB64u(body.k))
    return { ok: false, error: "fingerprint" };
  if (typeof body.keys !== "object" || body.keys === null || Array.isArray(body.keys))
    return { ok: false, error: "keys" };
  const keys = /* @__PURE__ */ new Map();
  for (const [role, value] of Object.entries(body.keys)) {
    if (!isAgentRole(role)) continue;
    const entry = value;
    const id = entry?.id;
    const pkcs8 = typeof entry?.key === "string" ? fromB64u(entry.key) : null;
    if (typeof id !== "string" || !SERVICE_ID.test(id) || !pkcs8 || !pkcs8.length || pkcs8.length > KEY_MAX_BYTES)
      return { ok: false, error: "keys" };
    keys.set(role, { id, pkcs8 });
  }
  if (keys.size === 0) return { ok: false, error: "keys" };
  const bundle = Object.freeze({
    address,
    fingerprint: body.k,
    roles: Object.freeze(AGENT_ROLES.filter((role) => keys.has(role)))
  });
  KEYS.set(bundle, keys);
  return { ok: true, bundle };
}
async function roleSigner(bundle, role) {
  const entry = KEYS.get(bundle)?.get(role);
  if (!entry) return null;
  const key = await importPrivateKey(entry.pkcs8);
  return key ? { id: `k.${entry.id}`, key } : null;
}
var BUNDLE_PREFIX, BUNDLE_PATTERN, PKCS8_P256_START, AGENT_ROLES, FINGERPRINT, KEY_MAX_BYTES, KEYS;
var init_bundle = __esm({
  "../../src/core/link/bundle.ts"() {
    "use strict";
    init_pair_link();
    init_sign();
    BUNDLE_PREFIX = "buba-agents-v1.";
    BUNDLE_PATTERN = /buba-agents-v1\.[A-Za-z0-9_-]{40,}/;
    PKCS8_P256_START = ["MIGHAgEAMBMGByqGSM49", "AgEGCCqGSM49AwEHBG0w"].join("");
    AGENT_ROLES = [
      "manager",
      "planner",
      "builder",
      "reviewer",
      "tester",
      "integrator",
      "reader"
    ];
    FINGERPRINT = /^[A-Za-z0-9_-]{43}$/;
    KEY_MAX_BYTES = 512;
    KEYS = /* @__PURE__ */ new WeakMap();
  }
});

// ../../src/core/bases/ops/types.ts
var OP_NAMES, READ_OPS, isOpName;
var init_types2 = __esm({
  "../../src/core/bases/ops/types.ts"() {
    "use strict";
    OP_NAMES = [
      "whoami",
      "bases",
      "rows",
      "row",
      "changes",
      "acceptances",
      "row-new",
      "row-set",
      "task-take",
      "row-link",
      "row-pr",
      "row-duplicate",
      "row-text",
      "row-comment",
      "comment-edit"
    ];
    READ_OPS = ["whoami", "bases", "rows", "row", "changes", "acceptances"];
    isOpName = (value) => typeof value === "string" && OP_NAMES.includes(value);
  }
});

// ../../src/core/link/wire-limits.ts
var WIRE_MAX, TEXT_WIRE_MAX;
var init_wire_limits = __esm({
  "../../src/core/link/wire-limits.ts"() {
    "use strict";
    WIRE_MAX = 256 * 1024;
    TEXT_WIRE_MAX = 200 * 1024;
  }
});

// args.ts
function parseArgs(argv) {
  const [first, ...rest] = argv;
  if (first === void 0 || first === "help" || first === "--help" || first === "-h")
    return { kind: "help" };
  const name = first.startsWith("buba:") ? first.slice("buba:".length) : first;
  if (rest.includes("--help") || rest.includes("-h")) return { kind: "help" };
  const media = MEDIA_COMMANDS.includes(name);
  if (!isOpName(name) && !media)
    return {
      kind: "refusal",
      message: `no operation "${clip(first)}"; operations: ${[...OP_NAMES, ...MEDIA_COMMANDS].join(", ")}`
    };
  const input = {};
  let role = null;
  for (const arg of rest) {
    const at = arg.indexOf("=");
    const key = at < 0 ? arg : arg.slice(0, at);
    if (!FLAG.test(key))
      return { kind: "refusal", message: `"${clip(key)}" is not a flag: flags are key=value` };
    if (key === "as") {
      if (role !== null || at < 0) return { kind: "refusal", message: "as= is given once, as as=<role>" };
      role = arg.slice(at + 1).trim();
      continue;
    }
    if (Object.hasOwn(input, key)) return { kind: "refusal", message: `${key}= is given twice` };
    input[key] = at < 0 ? true : arg.slice(at + 1);
  }
  const idem = input.idem;
  if (idem !== void 0) {
    if (media ? name === "image-get" : !isWriteOpName(name))
      return { kind: "refusal", message: `${name} only reads: it takes no idem=` };
    if (idem === true || !IDEM.test(idem))
      return { kind: "refusal", message: "idem= is a key of 8 to 64 letters, digits, _ and -" };
  }
  return media ? { kind: "media", op: name, role, input } : { kind: "call", op: name, role, input };
}
function clip(text) {
  if (text.includes("buba-agents-v1")) return "<the bundle>";
  const line = text.replace(/[\r\n\t]/g, " ");
  return line.length > 40 ? `${line.slice(0, 40)}…` : line;
}
var WRITE_OP_NAMES, isWriteOpName, IDEM, FLAG, MEDIA_COMMANDS;
var init_args = __esm({
  "args.ts"() {
    "use strict";
    init_types2();
    WRITE_OP_NAMES = OP_NAMES.filter((name) => !READ_OPS.includes(name));
    isWriteOpName = (name) => WRITE_OP_NAMES.includes(name);
    IDEM = /^[A-Za-z0-9_-]{8,64}$/;
    FLAG = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
    MEDIA_COMMANDS = ["image-put", "image-get"];
  }
});

// ../../src/core/media/headers-common.ts
function need(condition, detail) {
  if (!condition) throw new HeaderError("malformed", detail);
}
function size(width, height, frames = 1, maxFrames = IMAGE_HEADER_LIMITS.frames) {
  need(width > 0 && height > 0, "Zero image dimension");
  if (width > IMAGE_HEADER_LIMITS.side || height > IMAGE_HEADER_LIMITS.side)
    throw new HeaderError("dimensions", "Image side exceeds 16384 pixels");
  if (frames > maxFrames) throw new HeaderError("frames", "Image exceeds 500 frames");
  if (width * height * frames > IMAGE_HEADER_LIMITS.pixels)
    throw new HeaderError("pixels", "Canvas pixels across all frames exceed 40000000");
  return { width, height, frames };
}
var IMAGE_HEADER_LIMITS, HeaderError, Headers;
var init_headers_common = __esm({
  "../../src/core/media/headers-common.ts"() {
    "use strict";
    IMAGE_HEADER_LIMITS = Object.freeze({
      bytes: 10 * 1024 * 1024,
      side: 16384,
      pixels: 4e7,
      frames: 500
    });
    HeaderError = class extends Error {
      code;
      constructor(code, detail) {
        super(detail);
        this.code = code;
      }
    };
    Headers = class {
      bytes;
      constructor(bytes) {
        this.bytes = bytes;
      }
      has(at, length, end = this.bytes.length) {
        return at >= 0 && length >= 0 && at + length <= end && end <= this.bytes.length;
      }
      check(at, length, end = this.bytes.length) {
        need(this.has(at, length, end), "Truncated image structure");
      }
      u8(at) {
        this.check(at, 1);
        return this.bytes[at];
      }
      be16(at) {
        this.check(at, 2);
        return this.bytes[at] * 256 + this.bytes[at + 1];
      }
      le16(at) {
        return this.u8(at) + this.u8(at + 1) * 256;
      }
      le24(at) {
        return this.le16(at) + this.u8(at + 2) * 65536;
      }
      be32(at) {
        return this.be16(at) * 65536 + this.be16(at + 2);
      }
      le32(at) {
        return this.le16(at) + this.le16(at + 2) * 65536;
      }
      text(at, length) {
        this.check(at, length);
        let value = "";
        for (let n = at; n < at + length; n++) value += String.fromCharCode(this.bytes[n]);
        return value;
      }
    };
  }
});

// ../../src/core/link/media-wire.ts
function parseImageTarget(raw) {
  if (!statusObject(raw)) return null;
  if (raw.kind === "field" && exact(raw, ["kind", "field"]) && statusId(raw.field))
    return { kind: "field", field: raw.field };
  if (raw.kind === "comment" && exact(raw, ["kind", "first", "version"]) && statusId(raw.first) && statusId(raw.version))
    return { kind: "comment", first: raw.first, version: raw.version };
  if (raw.kind === "new-comment" && exact(raw, ["kind", "step"]) && raw.step === 0)
    return { kind: "new-comment", step: 0 };
  return null;
}
function imageSlot(target, oid) {
  return target.kind === "field" ? `field:${target.field}` : target.kind === "comment" ? `comment:${target.first}` : `comment-op:${oid}`;
}
var statusId, statusObject, mediaWireId, mediaWireObject, exact;
var init_media_wire = __esm({
  "../../src/core/link/media-wire.ts"() {
    "use strict";
    init_headers_common();
    statusId = (value) => typeof value === "string" && value.length > 0 && value.length <= 200 && !/[/\\]/.test(value) && ![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
    statusObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
    mediaWireId = statusId;
    mediaWireObject = statusObject;
    exact = (raw, keys) => Object.keys(raw).length === keys.length && keys.every((key) => Object.hasOwn(raw, key));
  }
});

// ../../src/core/link/image-command.ts
function readImageLinkInput(value) {
  if (!mediaWireObject(value) || Object.keys(value).some((key) => !["base", "row", "ref", "target", "idem", "newComment"].includes(key)) || !mediaWireId(value.base) || !mediaWireId(value.row) || !mediaWireId(value.ref) || typeof value.idem !== "string" || !IMAGE_COMMAND_IDEM.test(value.idem))
    return { ok: false, why: "shape" };
  const target = parseImageTarget(value.target);
  if (!target) return { ok: false, why: "target" };
  const input = {
    base: value.base,
    row: value.row,
    ref: value.ref,
    target,
    idem: value.idem
  };
  if (target.kind !== "new-comment")
    return value.newComment === void 0 ? { ok: true, input } : { ok: false, why: "comment" };
  const comment = value.newComment;
  if (!mediaWireObject(comment) || Object.keys(comment).some((key) => !["text", "kind", "thread"].includes(key)) || typeof comment.text !== "string" || !comment.text.trim() || comment.text.length > 64 * 1024 || comment.kind !== void 0 && !COMMENT_KINDS.includes(comment.kind) || comment.thread !== void 0 && !mediaWireId(comment.thread))
    return { ok: false, why: "comment" };
  input.newComment = {
    text: comment.text.trim(),
    ...comment.kind === void 0 ? {} : { kind: comment.kind },
    ...comment.thread === void 0 ? {} : { thread: comment.thread }
  };
  return { ok: true, input };
}
async function imageActionOid(space, signerId, idem) {
  if (!SPACE.test(space) || !/^k\.[A-Za-z0-9_-]{8,200}$/u.test(signerId) || !IMAGE_COMMAND_IDEM.test(idem))
    throw new Error("image-command-identity");
  return `img${(await sha256Hex(`buba-image-action-v1
${space}
${signerId}
${idem}`)).slice(0, 60)}`;
}
var IMAGE_COMMAND_IDEM;
var init_image_command = __esm({
  "../../src/core/link/image-command.ts"() {
    "use strict";
    init_types();
    init_pair_link();
    init_sign();
    init_media_wire();
    IMAGE_COMMAND_IDEM = /^[A-Za-z0-9_-]{8,64}$/;
  }
});

// transport.ts
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
function codeOf(error, fallback) {
  let at = error;
  for (let depth = 0; depth < 4 && at && typeof at === "object"; depth++) {
    const code = at.code;
    if (typeof code === "string" && /^[A-Z0-9_]{2,40}$/.test(code)) return code;
    const name = at.name;
    if (name === "TimeoutError" || name === "AbortError") return "timeout";
    at = at.cause;
  }
  return fallback;
}
function lowerHeaders(entries) {
  const out = {};
  for (const [name, value] of entries) out[name.toLowerCase()] = value;
  return out;
}
function viaFetch(fetchImpl) {
  return async (request) => {
    let response;
    try {
      response = await fetchImpl(request.url, {
        method: request.method,
        headers: request.headers,
        body: new Uint8Array(request.body),
        redirect: "manual",
        signal: AbortSignal.timeout(request.timeoutMs)
      });
    } catch (error) {
      throw new TransportError("connect", codeOf(error, "fetch-failed"));
    }
    const reader = response.body?.getReader();
    const chunks = [];
    let size2 = 0;
    try {
      if (Number(response.headers.get("content-length")) > answerMax(request))
        throw new TransportError("body", "too-large");
      if (reader) {
        for (; ; ) {
          const { done, value } = await reader.read();
          if (done) break;
          size2 += value.byteLength;
          if (size2 > answerMax(request)) throw new TransportError("body", "too-large");
          chunks.push(value);
        }
      }
    } catch (error) {
      if (reader) void reader.cancel().catch(() => {
      });
      if (error instanceof TransportError) throw error;
      throw new TransportError("body", codeOf(error, "broken"));
    } finally {
      reader?.releaseLock();
    }
    const body = new Uint8Array(size2);
    let offset = 0;
    for (const chunk2 of chunks) {
      body.set(chunk2, offset);
      offset += chunk2.byteLength;
    }
    return { status: response.status, headers: lowerHeaders(response.headers.entries()), body };
  };
}
function loopback(host) {
  return host === "localhost" || host === "localhost." || host === "::1" || net.isIPv4(host) && host.startsWith("127.") || /^::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}$/.test(host);
}
function proxyFor(target, env) {
  const host = target.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (loopback(host)) return null;
  const skip = (env.NO_PROXY ?? env.no_proxy ?? "").split(",").map((entry) => entry.trim().toLowerCase()).filter(Boolean);
  for (const entry of skip) {
    if (entry === "*") return null;
    const name = entry.replace(/^\*?\./, "").replace(/:\d+$/, "");
    if (host === name || host.endsWith(`.${name}`)) return null;
  }
  const text = env.HTTPS_PROXY ?? env.https_proxy ?? "";
  if (!text) return null;
  try {
    const proxy = new URL(text);
    return proxy.protocol === "http:" && proxy.hostname ? proxy : null;
  } catch {
    return null;
  }
}
function openTunnel(proxy, host, port, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(Number(proxy.port || 80), proxy.hostname.replace(/^\[|\]$/g, ""));
    let head = Buffer.alloc(0);
    const stop = () => {
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
      socket.setTimeout(0);
    };
    const fail = (code) => {
      stop();
      socket.destroy();
      reject(new TransportError("connect", code));
    };
    const onError = (error) => fail(codeOf(error, "proxy-failed"));
    const onClose = () => fail("proxy-closed");
    const onData = (chunk2) => {
      head = Buffer.concat([head, chunk2]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) {
        if (head.length > 16 * 1024) fail("proxy-answer");
        return;
      }
      const status = /^HTTP\/1\.[01] (\d{3})/.exec(head.subarray(0, end).toString("latin1"))?.[1];
      if (status !== "200") return fail(status ? `proxy-${status}` : "proxy-answer");
      stop();
      const rest = head.subarray(end + 4);
      if (rest.length) socket.unshift(rest);
      resolve(socket);
    };
    socket.setTimeout(timeoutMs, () => fail("timeout"));
    socket.on("error", onError);
    socket.on("close", onClose);
    socket.on("data", onData);
    socket.once("connect", () => {
      const authority = `${host.includes(":") ? `[${host}]` : host}:${port}`;
      const auth = proxy.username ? `Proxy-Authorization: Basic ${Buffer.from(
        `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`
      ).toString("base64")}\r
` : "";
      socket.write(`CONNECT ${authority} HTTP/1.1\r
Host: ${authority}\r
${auth}\r
`);
    });
  });
}
function startTls(socket, host, timeoutMs) {
  return new Promise((resolve, reject) => {
    const secure = tls.connect({
      socket,
      host,
      ALPNProtocols: ["http/1.1"],
      ...net.isIP(host) ? {} : { servername: host }
    });
    secure.setTimeout(timeoutMs, () => {
      secure.destroy();
      reject(new TransportError("connect", "timeout"));
    });
    secure.once("secureConnect", () => {
      secure.setTimeout(0);
      resolve(secure);
    });
    secure.once("error", (error) => reject(new TransportError("connect", codeOf(error, "tls-failed"))));
  });
}
function viaNode(request, target, socket) {
  const secure = !socket && target.protocol === "https:";
  const nodeRequest = secure ? https.request : http.request;
  return new Promise((resolve, reject) => {
    let began = false;
    const fail = (code) => {
      reject(new TransportError(began ? "body" : "connect", code));
      sent.destroy();
    };
    const sent = nodeRequest(
      {
        ...socket ? { createConnection: () => socket } : {
          hostname: target.hostname.replace(/^\[|\]$/g, ""),
          port: target.port,
          agent: secure ? directHttps : directHttp
        },
        method: request.method,
        path: target.pathname + target.search,
        headers: {
          ...request.headers,
          host: target.host,
          "content-length": String(request.body.length),
          connection: "close"
        },
        signal: AbortSignal.timeout(request.timeoutMs)
      },
      (response) => {
        began = true;
        const chunks = [];
        let size2 = 0;
        response.once("error", (error) => fail(codeOf(error, "broken")));
        if (Number(response.headers["content-length"]) > answerMax(request)) return fail("too-large");
        response.on("data", (chunk2) => {
          size2 += chunk2.length;
          if (size2 > answerMax(request)) return fail("too-large");
          chunks.push(chunk2);
        });
        response.once("end", () => {
          if (!response.complete) return fail("broken");
          const headers = {};
          for (const [name, value] of Object.entries(response.headers))
            if (typeof value === "string") headers[name] = value;
          resolve({ status: response.statusCode ?? 0, headers, body: Buffer.concat(chunks, size2) });
        });
      }
    );
    sent.once("error", (error) => fail(codeOf(error, "broken")));
    sent.end(request.body);
  });
}
function viaTunnel(proxy) {
  return async (request) => {
    const target = new URL(request.url);
    const host = target.hostname.replace(/^\[|\]$/g, "");
    const port = Number(target.port || (target.protocol === "https:" ? 443 : 80));
    const raw = await openTunnel(proxy, host, port, request.timeoutMs);
    try {
      const socket = target.protocol === "https:" ? await startTls(raw, host, request.timeoutMs) : raw;
      return await viaNode(request, target, socket);
    } finally {
      raw.destroy();
    }
  };
}
function transport(options) {
  if (!options.fetch && loopback(options.target.hostname.replace(/^\[|\]$/g, ""))) {
    return { send: (request) => viaNode(request, options.target), mode: () => "direct" };
  }
  const byFetch = viaFetch(options.fetch ?? fetch);
  const proxy = proxyFor(options.target, options.env);
  const byTunnel = proxy ? viaTunnel(proxy) : null;
  let mode = "fetch";
  const send = async (request) => {
    if (mode === "fetch" || !byTunnel) {
      try {
        return await byFetch(request);
      } catch (error) {
        if (!(error instanceof TransportError) || error.stage !== "connect" || !byTunnel) throw error;
        mode = "tunnel";
        throw new TransportError("connect", error.code, true);
      }
    }
    return byTunnel(request);
  };
  return { send, mode: () => mode };
}
var ANSWER_MAX_BYTES, TransportError, answerMax, directHttp, directHttps;
var init_transport = __esm({
  "transport.ts"() {
    "use strict";
    ANSWER_MAX_BYTES = 32 * 1024 * 1024;
    TransportError = class extends Error {
      stage;
      code;
      /** The way switched to the tunnel: the caller signs the request anew and sends it again at once. */
      switched;
      constructor(stage, code, switched = false) {
        super(`${stage === "connect" ? "no connection" : "the answer broke off"} (${code})`);
        this.name = "TransportError";
        this.stage = stage;
        this.code = code;
        this.switched = switched;
      }
    };
    answerMax = (request) => Number.isSafeInteger(request.maxAnswerBytes) && request.maxAnswerBytes > 0 ? Math.min(request.maxAnswerBytes, ANSWER_MAX_BYTES) : ANSWER_MAX_BYTES;
    directHttp = new http.Agent();
    directHttps = new https.Agent();
  }
});

// ../../src/core/media/png-headers.ts
function crc(h, start, end) {
  let value = 4294967295;
  for (let at = start; at < end; at++) value = crcTable[(value ^ h.bytes[at]) & 255] ^ value >>> 8;
  return (value ^ 4294967295) >>> 0;
}
function pngHeaders(h, requireAnimation = false) {
  let at = 8;
  let width = 0;
  let height = 0;
  let color = -1;
  let depth = 0;
  let palette = 0;
  let transparency = false;
  let idat = false;
  let idatEnded = false;
  const defaultData = new ZlibHeader();
  let declared = 0;
  let animated = 0;
  let sequence = 0;
  let includedDefault = false;
  let frameData;
  let defaultFrame = false;
  while (at < h.bytes.length) {
    h.check(at, 12);
    const length = h.be32(at);
    const kind = h.text(at + 4, 4);
    need(/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(kind), "Invalid PNG chunk type");
    const data = at + 8;
    const end = data + length;
    h.check(data, length + 4);
    need(h.be32(end) === crc(h, at + 4, end), "PNG chunk CRC mismatch");
    need(at === 8 ? kind === "IHDR" : kind !== "IHDR", "PNG requires one initial IHDR");
    if (idat && kind !== "IDAT") idatEnded = true;
    if (kind === "IHDR") {
      need(length === 13, "Invalid PNG IHDR size");
      width = h.be32(data);
      height = h.be32(data + 4);
      pngSize(width, height);
      depth = h.u8(data + 8);
      color = h.u8(data + 9);
      const depths = {
        0: [1, 2, 4, 8, 16],
        2: [8, 16],
        3: [1, 2, 4, 8],
        4: [8, 16],
        6: [8, 16]
      };
      need(depths[color]?.includes(depth), "Invalid PNG color type or bit depth");
      need(
        h.u8(data + 10) === 0 && h.u8(data + 11) === 0 && h.u8(data + 12) <= 1,
        "Invalid PNG IHDR methods"
      );
    } else if (kind === "PLTE") {
      need(!palette && !idat && !transparency && color !== 0 && color !== 4, "Invalid PNG palette order");
      need(length > 0 && length % 3 === 0 && length <= 768, "Invalid PNG palette size");
      palette = length / 3;
      need(color !== 3 || palette <= 2 ** depth, "PNG palette exceeds bit depth");
    } else if (kind === "tRNS") {
      need(!transparency && !idat, "Invalid PNG transparency order");
      need(
        color === 0 && length === 2 || color === 2 && length === 6 || color === 3 && length > 0 && length <= palette,
        "Invalid PNG transparency"
      );
      transparency = true;
    } else if (kind === "acTL") {
      need(!declared && !idat && length === 8, "Invalid APNG animation control");
      declared = h.be32(data);
      need(declared > 0, "APNG must declare frames");
      pngSize(width, height, declared);
    } else if (kind === "fcTL") {
      need(declared && length === 26, "APNG frame without animation control");
      frameData?.finish();
      need(h.be32(data) === sequence++, "APNG frame sequence mismatch");
      const fw = h.be32(data + 4);
      const fh = h.be32(data + 8);
      const x = h.be32(data + 12);
      const y = h.be32(data + 16);
      need(fw > 0 && fh > 0 && x + fw <= width && y + fh <= height, "APNG frame outside canvas");
      need(h.u8(data + 24) <= 2 && h.u8(data + 25) <= 1, "Invalid APNG frame methods");
      defaultFrame = !idat;
      if (defaultFrame) {
        need(
          animated === 0 && fw === width && fh === height && x === 0 && y === 0,
          "Invalid APNG default frame"
        );
        includedDefault = true;
      }
      animated++;
      need(animated <= declared, "APNG has more frames than declared");
      pngSize(width, height, animated + (includedDefault ? 0 : 1));
      frameData = defaultFrame ? defaultData : new ZlibHeader();
    } else if (kind === "IDAT") {
      need(!idatEnded && (color !== 3 || palette > 0), "Invalid PNG image data order");
      idat = true;
      defaultData.add(h, data, end);
    } else if (kind === "fdAT") {
      need(idat && declared && frameData && !defaultFrame && length >= 4, "APNG data without a frame");
      need(h.be32(data) === sequence++, "APNG data sequence mismatch");
      frameData.add(h, data + 4, end);
    } else if (kind === "IEND") {
      need(length === 0 && end + 4 === h.bytes.length && idat, "Invalid PNG end");
      defaultData.finish();
      frameData?.finish();
      need(!declared || animated === declared, "APNG declared and actual frames disagree");
      if (requireAnimation && !declared)
        throw new HeaderError("mismatch", "APNG MIME requires animation control");
      return pngSize(width, height, declared ? animated + (includedDefault ? 0 : 1) : 1);
    } else {
      need((h.u8(at + 4) & 32) !== 0, "Unknown critical PNG chunk");
    }
    at = end + 4;
  }
  need(false, "Missing PNG IEND");
}
var crcTable, ZlibHeader, pngSize;
var init_png_headers = __esm({
  "../../src/core/media/png-headers.ts"() {
    "use strict";
    init_headers_common();
    crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
      for (let bit = 0; bit < 8; bit++) value = value & 1 ? 3988292384 ^ value >>> 1 : value >>> 1;
      return value >>> 0;
    });
    ZlibHeader = class {
      length = 0;
      first = 0;
      add(h, at, end) {
        if (this.length === 0 && at < end) this.first = h.u8(at);
        const second = this.length === 0 ? at + 1 : at;
        if (this.length <= 1 && second < end) {
          const flags = h.u8(second);
          need((this.first & 15) === 8 && this.first >>> 4 <= 7, "Invalid PNG compression header");
          need(((this.first << 8) + flags) % 31 === 0 && !(flags & 32), "Invalid PNG zlib flags");
        }
        this.length += end - at;
      }
      finish() {
        need(this.length >= 8, "Missing PNG compressed image data");
      }
    };
    pngSize = (width, height, frames = 1) => size(width, height, frames, Infinity);
  }
});

// ../../src/core/media/jpeg-headers.ts
function jpegHeaders(h) {
  let at = 2;
  let width = 0;
  let height = 0;
  let progressive = false;
  let lossless = false;
  let arithmetic = false;
  let precision = 0;
  let scans = 0;
  let afterFirstScan = false;
  let requiresDnl = false;
  let dnl = false;
  let restartInterval = 0;
  const components = /* @__PURE__ */ new Map();
  const samplingFactors = /* @__PURE__ */ new Map();
  let maxHorizontal = 0;
  const progression = /* @__PURE__ */ new Map();
  const seenComponents = /* @__PURE__ */ new Set();
  const quantization = /* @__PURE__ */ new Set();
  const huffman = /* @__PURE__ */ new Set();
  while (at < h.bytes.length) {
    need(h.u8(at++) === 255, "Missing JPEG marker");
    while (h.u8(at) === 255) at++;
    const marker = h.u8(at++);
    const firstScanBoundary = afterFirstScan;
    afterFirstScan = false;
    if (requiresDnl && scans > 0)
      need(marker === 220 && firstScanBoundary, "Missing JPEG DNL after first scan");
    if (marker === 217) {
      need(
        scans > 0 && at === h.bytes.length && seenComponents.size === components.size,
        "Incomplete JPEG image"
      );
      return size(width, height);
    }
    need(
      marker !== 0 && marker !== 216 && marker !== 1 && !(marker >= 208 && marker <= 215),
      "Unexpected JPEG marker"
    );
    const length = h.be16(at);
    need(length >= 2, "Invalid JPEG segment length");
    h.check(at, length);
    const data = at + 2;
    const end = at + length;
    if (marker >= 192 && marker <= 207 && ![196, 200, 204].includes(marker)) {
      if (![192, 193, 194, 195, 201, 202, 203].includes(marker))
        throw new HeaderError(
          "unsupported",
          "Hierarchical JPEG differential frames require DHP/EXP validation"
        );
      need(!width, "Multiple JPEG frame headers");
      h.check(data, 6, end);
      progressive = marker === 194 || marker === 202;
      lossless = marker === 195 || marker === 203;
      arithmetic = marker >= 201;
      precision = h.u8(data);
      need(
        marker === 192 ? precision === 8 : lossless ? precision >= 2 && precision <= 16 : precision === 8 || precision === 12,
        "Invalid JPEG sample precision for coding mode"
      );
      height = h.be16(data + 1);
      width = h.be16(data + 3);
      requiresDnl = height === 0;
      size(width, height || 1);
      const count = h.u8(data + 5);
      need(
        count >= 1 && (!progressive || count <= 4) && length === 8 + 3 * count,
        "Invalid JPEG frame components"
      );
      for (let n = 0; n < count; n++) {
        const p = data + 6 + n * 3;
        const id = h.u8(p);
        const sampling = h.u8(p + 1);
        const table = h.u8(p + 2);
        need(
          !components.has(id) && sampling >>> 4 >= 1 && sampling >>> 4 <= 4 && (sampling & 15) >= 1 && (sampling & 15) <= 4 && (lossless ? table === 0 : table <= 3),
          "Invalid JPEG component descriptor"
        );
        components.set(id, table);
        samplingFactors.set(id, sampling);
        maxHorizontal = Math.max(maxHorizontal, sampling >>> 4);
        progression.set(id, new Int8Array(64).fill(-1));
      }
    } else if (marker === 219) {
      let p = data;
      need(p < end, "Empty JPEG quantization tables");
      while (p < end) {
        const info = h.u8(p++);
        const precision2 = info >>> 4;
        need(precision2 <= 1 && (info & 15) <= 3, "Invalid JPEG quantization table");
        const bytes = precision2 ? 128 : 64;
        h.check(p, bytes, end);
        for (let i = 0; i < 64; i++)
          need((precision2 ? h.be16(p + i * 2) : h.u8(p + i)) > 0, "Zero JPEG quantization value");
        quantization.add(info & 15);
        p += bytes;
      }
    } else if (marker === 196) {
      let p = data;
      need(p < end, "Empty JPEG Huffman tables");
      while (p < end) {
        h.check(p, 17, end);
        const info = h.u8(p++);
        need(info >>> 4 <= 1 && (info & 15) <= 3, "Invalid JPEG Huffman table identifier");
        let count = 0;
        let leaves = 1;
        for (let bits = 0; bits < 16; bits++) {
          const n = h.u8(p++);
          count += n;
          leaves = leaves * 2 - n;
          need(leaves > 0, "Oversubscribed JPEG Huffman tree");
        }
        need(count > 0 && count <= 256, "Invalid JPEG Huffman symbol count");
        h.check(p, count, end);
        huffman.add(info);
        p += count;
      }
    } else if (marker === 204) {
      need(length >= 4 && (length - 2) % 2 === 0, "Invalid JPEG arithmetic conditioning length");
      for (let p = data; p < end; p += 2) {
        const info = h.u8(p);
        const value = h.u8(p + 1);
        need(info >>> 4 <= 1 && (info & 15) <= 3, "Invalid JPEG arithmetic table identifier");
        need(
          info >>> 4 === 0 ? (value & 15) <= value >>> 4 : value >= 1 && value <= 63,
          "Invalid JPEG arithmetic conditioning value"
        );
      }
    } else if (marker === 220) {
      need(
        width && scans === 1 && firstScanBoundary && !dnl && length === 4,
        "Invalid JPEG DNL order or size"
      );
      const lines = h.be16(data);
      size(width, lines);
      height = lines;
      requiresDnl = false;
      dnl = true;
    } else if (marker === 221) {
      need(length === 4, "Invalid JPEG restart interval");
      restartInterval = h.be16(data);
    } else if (marker === 218) {
      need(width && components.size, "JPEG scan without frame");
      h.check(data, 1, end);
      const count = h.u8(data);
      need(
        count >= 1 && count <= 4 && count <= components.size && length === 6 + count * 2,
        "Invalid JPEG scan components"
      );
      const spectral = data + 1 + 2 * count;
      const start = h.u8(spectral);
      const stop = h.u8(spectral + 1);
      const approximation = h.u8(spectral + 2);
      if (lossless) {
        need(
          start >= 1 && start <= 7 && stop === 0 && approximation >>> 4 === 0 && (approximation & 15) < precision,
          "Invalid lossless JPEG predictor or point transform"
        );
      } else if (progressive) {
        need(
          start <= stop && stop <= 63 && (start !== 0 || stop === 0) && (start === 0 || count === 1),
          "Invalid progressive JPEG spectral range"
        );
        const high = approximation >>> 4;
        const low = approximation & 15;
        need(
          high <= 13 && low <= 13 && (high === 0 || high === low + 1),
          "Invalid progressive JPEG approximation"
        );
      } else
        need(start === 0 && stop === 63 && approximation === 0, "Invalid sequential JPEG scan parameters");
      const scanComponents = /* @__PURE__ */ new Set();
      let units = 0;
      let singleHorizontal = 1;
      for (let n = 0; n < count; n++) {
        const id = h.u8(data + 1 + 2 * n);
        const tables = h.u8(data + 2 + 2 * n);
        need(components.has(id) && !scanComponents.has(id), "Unknown or duplicate JPEG scan component");
        const sampling = samplingFactors.get(id);
        singleHorizontal = sampling >>> 4;
        units += singleHorizontal * (sampling & 15);
        need(lossless || quantization.has(components.get(id)), "Missing JPEG quantization table");
        const dc = tables >>> 4;
        const ac = tables & 15;
        need(dc <= 3 && ac <= 3, "Invalid JPEG scan table selectors");
        need(!lossless || ac === 0, "Lossless JPEG AC selector must be zero");
        need(
          arithmetic || progressive && (start !== 0 || approximation >>> 4 !== 0) || huffman.has(dc),
          "Missing JPEG DC table"
        );
        need(
          arithmetic || lossless || progressive && start === 0 || huffman.has(16 | ac),
          "Missing JPEG AC table"
        );
        const previous = progression.get(id);
        if (progressive) {
          need(start === 0 || previous[0] >= 0, "JPEG AC scan precedes DC scan");
          const high = approximation >>> 4;
          const low = approximation & 15;
          for (let coefficient = start; coefficient <= stop; coefficient++) {
            need(previous[coefficient] === (high === 0 ? -1 : high), "Invalid JPEG refinement order");
            previous[coefficient] = low;
          }
        } else {
          need(!seenComponents.has(id), "Repeated sequential JPEG component");
        }
        scanComponents.add(id);
        seenComponents.add(id);
      }
      need(count === 1 || units <= 10, "JPEG interleaved MCU exceeds ten data units");
      if (lossless && restartInterval) {
        const columns = Math.ceil(width * (count === 1 ? singleHorizontal : 1) / maxHorizontal);
        need(restartInterval % columns === 0, "Lossless JPEG restart interval splits an MCU row");
      }
      let p = end;
      let payload = 0;
      let restart = 0;
      for (; ; ) {
        const value = h.u8(p++);
        if (value !== 255) {
          payload++;
          continue;
        }
        const mark = p - 1;
        while (h.u8(p) === 255) p++;
        const next = h.u8(p);
        if (next === 0) {
          need(p === mark + 1, "Invalid JPEG byte stuffing");
          payload++;
          p++;
        } else if (next >= 208 && next <= 215) {
          need(restartInterval > 0 && next === 208 + restart++ % 8, "Invalid JPEG restart marker");
          p++;
        } else {
          need(arithmetic || payload > 0, "Empty JPEG entropy scan");
          at = mark;
          scans++;
          afterFirstScan = scans === 1;
          break;
        }
      }
      continue;
    } else if (marker === 222 || marker === 223 || marker === 200) {
      throw new HeaderError(
        "unsupported",
        "JPEG hierarchy or reserved structural extension cannot be verified"
      );
    } else {
      need(marker >= 224 && marker <= 239 || marker === 254, "Unknown JPEG segment");
    }
    at = end;
  }
  need(false, "Missing JPEG EOI");
}
var init_jpeg_headers = __esm({
  "../../src/core/media/jpeg-headers.ts"() {
    "use strict";
    init_headers_common();
  }
});

// ../../src/core/media/gif-headers.ts
function blocks(h, at) {
  let bytes = 0;
  for (; ; ) {
    const length = h.u8(at++);
    if (!length) return { end: at, bytes };
    h.check(at, length);
    bytes += length;
    at += length;
  }
}
function gifHeaders(h) {
  h.check(0, 13);
  const width = h.le16(6);
  const height = h.le16(8);
  size(width, height);
  const packed = h.u8(10);
  const globalColors = packed & 128 ? 2 << (packed & 7) : 0;
  need(!globalColors || h.u8(11) < globalColors, "GIF background outside palette");
  let at = 13 + globalColors * 3;
  h.check(13, globalColors * 3);
  let frames = 0;
  let control = false;
  let transparent;
  while (at < h.bytes.length) {
    const kind = h.u8(at++);
    if (kind === 59) {
      need(frames > 0 && !control && at === h.bytes.length, "Invalid GIF trailer");
      return size(width, height, frames);
    }
    if (kind === 44) {
      h.check(at, 9);
      const fw = h.le16(at + 4);
      const fh = h.le16(at + 6);
      need(
        fw > 0 && fh > 0 && h.le16(at) + fw <= width && h.le16(at + 2) + fh <= height,
        "GIF frame outside canvas"
      );
      const flags = h.u8(at + 8);
      need(!(flags & 24), "Reserved GIF image flags");
      const localColors = flags & 128 ? 2 << (flags & 7) : 0;
      const colors = localColors || globalColors;
      need(colors > 0, "GIF image has no color table");
      need(transparent === void 0 || transparent < colors, "GIF transparency outside palette");
      at += 9;
      h.check(at, localColors * 3 + 1);
      at += localColors * 3;
      const codeSize = h.u8(at++);
      need(codeSize >= 2 && codeSize <= 8, "Invalid GIF LZW code size");
      const payload = blocks(h, at);
      need(payload.bytes > 0, "Empty GIF image data");
      at = payload.end;
      size(width, height, ++frames);
      control = false;
      transparent = void 0;
    } else if (kind === 33) {
      need(h.text(0, 6) === "GIF89a", "GIF87a contains an extension");
      const label = h.u8(at++);
      if (label === 249) {
        h.check(at, 6);
        need(!control && h.u8(at) === 4 && h.u8(at + 5) === 0, "Invalid GIF graphics control");
        const flags = h.u8(at + 1);
        need(!(flags & 224) && (flags >>> 2 & 7) <= 3, "Invalid GIF graphics control flags");
        transparent = flags & 1 ? h.u8(at + 4) : void 0;
        control = true;
        at += 6;
      } else if (label === 254) {
        at = blocks(h, at).end;
      } else if (label === 255) {
        need(h.u8(at) === 11, "Invalid GIF application header");
        h.check(at + 1, 11);
        at = blocks(h, at + 12).end;
      } else if (label === 1) {
        h.check(at, 13);
        need(h.u8(at) === 12, "Invalid GIF plain-text header");
        const fw = h.le16(at + 5);
        const fh = h.le16(at + 7);
        need(
          fw > 0 && fh > 0 && h.le16(at + 1) + fw <= width && h.le16(at + 3) + fh <= height,
          "GIF text grid outside canvas"
        );
        need(h.u8(at + 9) > 0 && h.u8(at + 10) > 0, "Invalid GIF text cell size");
        need(globalColors > 0, "GIF text has no global color table");
        need(h.u8(at + 11) < globalColors && h.u8(at + 12) < globalColors, "GIF text color outside palette");
        need(transparent === void 0 || transparent < globalColors, "GIF transparency outside palette");
        at = blocks(h, at + 13).end;
        size(width, height, ++frames);
        control = false;
        transparent = void 0;
      } else need(false, "Unknown GIF extension");
    } else need(false, "Unknown GIF block");
  }
  need(false, "Missing GIF trailer");
}
var init_gif_headers = __esm({
  "../../src/core/media/gif-headers.ts"() {
    "use strict";
    init_headers_common();
  }
});

// ../../src/core/media/webp-headers.ts
function chunk(h, at, end) {
  h.check(at, 8, end);
  const length = h.le32(at + 4);
  const data = at + 8;
  const next = data + length + (length & 1);
  h.check(data, length + (length & 1), end);
  need(!(length & 1) || h.u8(next - 1) === 0, "Nonzero WebP chunk padding");
  return { kind: h.text(at, 4), data, end: data + length, next };
}
function bitstream(h, c) {
  if (c.kind === "VP8L") {
    h.check(c.data, 6, c.end);
    need(h.u8(c.data) === 47, "Invalid WebP lossless signature");
    const bits = h.le32(c.data + 1);
    need(bits >>> 29 === 0, "Unknown WebP lossless version");
    return { ...size((bits & 16383) + 1, (bits >>> 14 & 16383) + 1), alpha: !!(bits & 268435456) };
  }
  need(c.kind === "VP8 ", "Missing WebP bitstream");
  h.check(c.data, 11, c.end);
  const tag = h.le24(c.data);
  need(!(tag & 1) && (tag >>> 1 & 7) <= 3 && !!(tag & 16), "Invalid WebP VP8 keyframe");
  need(h.text(c.data + 3, 3) === "*", "Invalid WebP VP8 start code");
  const partition = tag >>> 5;
  need(partition > 0 && c.data + 10 + partition < c.end, "Truncated WebP VP8 partition");
  const w = h.le16(c.data + 6);
  const v = h.le16(c.data + 8);
  need(!(w & 49152) && !(v & 49152), "Scaled WebP VP8 frame is unsupported");
  return { ...size(w, v), alpha: false };
}
function alphaHeader(h, c, width, height) {
  h.check(c.data, 2, c.end);
  const flags = h.u8(c.data);
  need(!(flags & 192) && (flags >>> 4 & 3) <= 1 && (flags & 3) <= 1, "Invalid WebP alpha header");
  if ((flags & 3) === 0)
    need(c.end - c.data - 1 === width * height, "WebP raw alpha size disagrees with canvas");
}
function frame(h, at, end, width, height) {
  let image = false;
  let alpha;
  let transparent = false;
  while (at < end) {
    const c = chunk(h, at, end);
    if (c.kind === "ALPH") {
      need(!image && !alpha, "Invalid WebP frame alpha order");
      alphaHeader(h, c, width, height);
      alpha = c;
    } else if (c.kind === "VP8 " || c.kind === "VP8L") {
      need(!image && (!alpha || c.kind === "VP8 "), "Multiple WebP frame bitstreams");
      const dimensions = bitstream(h, c);
      need(
        dimensions.width === width && dimensions.height === height,
        "WebP frame and bitstream dimensions disagree"
      );
      transparent = !!alpha || dimensions.alpha;
      image = true;
    } else {
      need(isUnknown(c.kind), "Invalid WebP frame chunk");
    }
    at = c.next;
  }
  need(image, "Missing WebP frame image");
  return transparent;
}
function webpHeaders(h) {
  need(h.le32(4) + 8 === h.bytes.length && !(h.bytes.length & 1), "WebP RIFF size mismatch");
  let first = chunk(h, 12, h.bytes.length);
  while (isUnknown(first.kind)) {
    need(first.next < h.bytes.length, "Missing WebP image");
    first = chunk(h, first.next, h.bytes.length);
  }
  if (first.kind !== "VP8X") {
    const dimensions = bitstream(h, first);
    let at2 = first.next;
    while (at2 < h.bytes.length) {
      const extra = chunk(h, at2, h.bytes.length);
      need(isUnknown(extra.kind), "Simple WebP contains extra reconstruction chunks");
      at2 = extra.next;
    }
    return size(dimensions.width, dimensions.height);
  }
  need(first.end - first.data === 10, "Invalid WebP VP8X size");
  const flags = h.u8(first.data);
  need(!(flags & 193) && h.le24(first.data + 1) === 0, "Reserved WebP VP8X flags");
  const width = h.le24(first.data + 4) + 1;
  const height = h.le24(first.data + 7) + 1;
  size(width, height);
  const animation = !!(flags & 2);
  let anim = false;
  let frames = 0;
  let alpha;
  let transparent = false;
  let icc = false;
  let exif = false;
  let xmp = false;
  let at = first.next;
  while (at < h.bytes.length) {
    const c = chunk(h, at, h.bytes.length);
    if (c.kind === "ICCP") {
      need(!icc && !anim && !frames && !alpha && c.end > c.data, "Invalid WebP profile order");
      icc = true;
    } else if (c.kind === "ANIM") {
      need(animation && !anim && !frames && c.end - c.data === 6, "Invalid WebP animation control");
      anim = true;
    } else if (c.kind === "ANMF") {
      need(animation && anim, "WebP frame without animation control");
      h.check(c.data, 16, c.end);
      const x = h.le24(c.data) * 2;
      const y = h.le24(c.data + 3) * 2;
      const fw = h.le24(c.data + 6) + 1;
      const fh = h.le24(c.data + 9) + 1;
      need(
        x + fw <= width && y + fh <= height && !(h.u8(c.data + 15) & 252),
        "Invalid WebP frame rectangle or flags"
      );
      size(width, height, ++frames);
      transparent = frame(h, c.data + 16, c.end, fw, fh) || transparent;
    } else if (c.kind === "ALPH") {
      need(!animation && !alpha && !frames, "Invalid WebP alpha order");
      alphaHeader(h, c, width, height);
      alpha = c;
    } else if (c.kind === "VP8 " || c.kind === "VP8L") {
      need(!animation && !frames && (!alpha || c.kind === "VP8 "), "Invalid WebP still image order");
      const dimensions = bitstream(h, c);
      need(
        dimensions.width === width && dimensions.height === height,
        "WebP canvas and bitstream dimensions disagree"
      );
      transparent = !!alpha || dimensions.alpha;
      frames = 1;
    } else if (c.kind === "EXIF" || c.kind === "XMP ") {
      need(c.end > c.data, "Empty WebP metadata");
      if (c.kind === "EXIF") {
        need(!exif, "Duplicate WebP EXIF");
        exif = true;
      } else {
        need(!xmp, "Duplicate WebP XMP");
        xmp = true;
      }
    } else {
      need(isUnknown(c.kind), "Invalid WebP chunk order");
    }
    at = c.next;
  }
  need(frames > 0 && (!animation || anim), "Missing WebP image frames");
  need(
    icc === !!(flags & 32) && exif === !!(flags & 8) && xmp === !!(flags & 4),
    "WebP metadata flags disagree with chunks"
  );
  need(!transparent || !!(flags & 16), "WebP transparency flag is missing");
  return size(width, height, frames);
}
var known, isUnknown;
var init_webp_headers = __esm({
  "../../src/core/media/webp-headers.ts"() {
    "use strict";
    init_headers_common();
    known = /* @__PURE__ */ new Set(["VP8X", "ANIM", "ANMF", "ALPH", "VP8 ", "VP8L", "ICCP", "EXIF", "XMP ", "RIFF"]);
    isUnknown = (kind) => !known.has(kind);
  }
});

// ../../src/core/media/image-headers.ts
function validateImageHeaders(bytes, name, mime) {
  try {
    if (bytes.byteLength > IMAGE_HEADER_LIMITS.bytes) throw new HeaderError("bytes", "Image exceeds 10 MiB");
    const claimed = mime.trim().toLowerCase();
    if (![...extensions.values()].includes(claimed))
      throw new HeaderError("unsupported", "Only PNG, JPEG, GIF and WebP can be relayed");
    const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
    const named = extension ? extensions.get(extension) : void 0;
    if (!named) throw new HeaderError("unsupported", "Unsupported image filename extension");
    if (named !== claimed) throw new HeaderError("mismatch", "Filename extension and MIME disagree");
    const h = new Headers(bytes);
    const actual = h.has(0, 8) && h.text(0, 8) === "PNG\r\n\n" ? "image/png" : h.has(0, 2) && h.be16(0) === 65496 ? "image/jpeg" : h.has(0, 6) && ["GIF87a", "GIF89a"].includes(h.text(0, 6)) ? "image/gif" : h.has(0, 12) && h.text(0, 4) === "RIFF" && h.text(8, 4) === "WEBP" ? "image/webp" : void 0;
    if (!actual) throw new HeaderError("malformed", "Image signature is missing or truncated");
    if (actual !== named && !(actual === "image/png" && named === "image/apng"))
      throw new HeaderError("mismatch", "Image signature and MIME disagree");
    const parsers = {
      "image/png": pngHeaders,
      "image/jpeg": jpegHeaders,
      "image/gif": gifHeaders,
      "image/webp": webpHeaders
    };
    const dimensions = actual === "image/png" ? pngHeaders(h, named === "image/apng") : parsers[actual](h);
    return { ok: true, metadata: { ...dimensions, mime: named, bytes: bytes.byteLength } };
  } catch (error) {
    if (error instanceof HeaderError) return { ok: false, code: error.code, detail: error.message };
    throw error;
  }
}
var extensions;
var init_image_headers = __esm({
  "../../src/core/media/image-headers.ts"() {
    "use strict";
    init_headers_common();
    init_png_headers();
    init_jpeg_headers();
    init_gif_headers();
    init_webp_headers();
    extensions = /* @__PURE__ */ new Map([
      ["png", "image/png"],
      ["apng", "image/apng"],
      ["jpg", "image/jpeg"],
      ["jpeg", "image/jpeg"],
      ["jpe", "image/jpeg"],
      ["gif", "image/gif"],
      ["webp", "image/webp"]
    ]);
  }
});

// ../../src/core/link/wire-id.ts
function isWireId(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > WIRE_ID_MAX) return false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127 || code === 47 || code === 92) return false;
  }
  return true;
}
var WIRE_ID_MAX;
var init_wire_id = __esm({
  "../../src/core/link/wire-id.ts"() {
    "use strict";
    WIRE_ID_MAX = 200;
  }
});

// ../../src/core/link/media-limits.ts
function readMediaLimits(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw;
  if (KEYS2.some(
    (key) => typeof value[key] !== "number" || !Number.isSafeInteger(value[key]) || value[key] <= 0
  ) || value.chunkBytes > MEDIA_CHUNK_BYTES)
    return null;
  return Object.fromEntries(KEYS2.map((key) => [key, value[key]]));
}
var MEDIA_CHUNK_BYTES, KEYS2;
var init_media_limits = __esm({
  "../../src/core/link/media-limits.ts"() {
    "use strict";
    MEDIA_CHUNK_BYTES = 180 * 1024;
    KEYS2 = [
      "imageBytes",
      "chunkBytes",
      "spaceBytes",
      "baseBytes",
      "incompleteBytes",
      "concurrent",
      "signerConcurrent",
      "rowRefs",
      "hourBytes"
    ];
  }
});

// ../../src/platform/bases/service/media/protocol.ts
function readMediaLimits2(raw) {
  const limits = readMediaLimits(raw);
  requireMedia(limits, "answer", "Invalid or missing signed media limits");
  return limits;
}
function requireMedia(condition, code, message) {
  if (!condition) throw new MediaError(code, message);
}
function readMediaRef(raw) {
  requireMedia(object(raw), "answer", "Missing media manifest");
  requireMedia(
    raw.v === 1 && mediaId(raw.id) && mediaScopeId(raw.base) && mediaScopeId(raw.row) && typeof raw.slot === "string" && raw.slot.length > 0 && raw.slot.length <= 400 && hashId(raw.sha256) && mediaMime(raw.mime),
    "answer",
    "Invalid media manifest identity"
  );
  requireMedia(
    typeof raw.name === "string" && raw.name.length <= 1e3 && typeof raw.bytes === "number" && Number.isSafeInteger(raw.bytes) && raw.bytes > 0 && raw.bytes <= IMAGE_HEADER_LIMITS.bytes,
    "answer",
    "Invalid media manifest size"
  );
  for (const key of ["width", "height", "frames"])
    requireMedia(
      typeof raw[key] === "number" && Number.isSafeInteger(raw[key]) && raw[key] > 0,
      "answer",
      "Invalid media dimensions"
    );
  requireMedia(
    raw.width <= IMAGE_HEADER_LIMITS.side && raw.height <= IMAGE_HEADER_LIMITS.side && raw.width * raw.height * raw.frames <= IMAGE_HEADER_LIMITS.pixels && (!["image/gif", "image/webp"].includes(raw.mime) || raw.frames <= IMAGE_HEADER_LIMITS.frames),
    "answer",
    "Media manifest exceeds image limits"
  );
  return {
    v: 1,
    id: raw.id,
    base: raw.base,
    row: raw.row,
    slot: raw.slot,
    sha256: raw.sha256,
    bytes: raw.bytes,
    mime: raw.mime,
    name: raw.name,
    width: raw.width,
    height: raw.height,
    frames: raw.frames
  };
}
function sameRef(left, right) {
  return Object.keys(left).every((key) => left[key] === right[key]);
}
function encodeChunk(bytes) {
  requireMedia(bytes.byteLength <= MEDIA_CHUNK_BYTES, "chunk", "Media chunk exceeds the wire bound");
  let binary = "";
  for (const value of bytes) binary += String.fromCharCode(value);
  return btoa(binary);
}
function decodeChunk(text, expected) {
  requireMedia(
    typeof text === "string" && text.length <= Math.ceil(MEDIA_CHUNK_BYTES / 3) * 4 && text.length % 4 === 0 && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text),
    "chunk",
    "Invalid base64 media chunk"
  );
  let binary;
  try {
    binary = atob(text);
  } catch {
    throw new MediaError("chunk", "Invalid base64 media chunk");
  }
  requireMedia(binary.length === expected, "chunk", "Media chunk size disagrees with manifest");
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  requireMedia(encodeChunk(bytes) === text, "chunk", "Noncanonical media base64");
  return bytes;
}
var MEDIA_JSON_BYTES, MEDIA_ACTIONS, MediaError, object, mediaId, mediaScopeId, hashId, mediaMime, extensionOf, mimeOfName, chunkCount, chunkLength;
var init_protocol = __esm({
  "../../src/platform/bases/service/media/protocol.ts"() {
    "use strict";
    init_image_headers();
    init_wire_id();
    init_media_limits();
    init_media_limits();
    MEDIA_JSON_BYTES = 256 * 1024;
    MEDIA_ACTIONS = ["begin", "chunk", "commit", "read", "abort"];
    MediaError = class extends Error {
      code;
      retryable;
      reason;
      limit;
      constructor(code, message, retryable = false, detail) {
        super(message);
        this.name = "MediaError";
        this.code = code;
        this.retryable = retryable;
        if (detail?.reason && /^[a-z][a-z0-9-]{0,63}$/.test(detail.reason)) this.reason = detail.reason;
        if (Number.isSafeInteger(detail?.limit) && detail.limit > 0) this.limit = detail.limit;
      }
    };
    object = (value) => !!value && typeof value === "object" && !Array.isArray(value);
    mediaId = (value) => typeof value === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(value);
    mediaScopeId = isWireId;
    hashId = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
    mediaMime = (value) => typeof value === "string" && ["image/png", "image/apng", "image/jpeg", "image/gif", "image/webp"].includes(value);
    extensionOf = (mime) => ({
      "image/png": "png",
      "image/apng": "apng",
      "image/jpeg": "jpg",
      "image/gif": "gif",
      "image/webp": "webp"
    })[mime];
    mimeOfName = (name) => {
      const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
      return {
        png: "image/png",
        apng: "image/apng",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        jpe: "image/jpeg",
        gif: "image/gif",
        webp: "image/webp"
      }[extension ?? ""] ?? null;
    };
    chunkCount = (bytes, chunkBytes = MEDIA_CHUNK_BYTES) => Math.ceil(bytes / chunkBytes);
    chunkLength = (bytes, index, chunkBytes = MEDIA_CHUNK_BYTES) => Math.min(chunkBytes, bytes - index * chunkBytes);
  }
});

// ../../src/platform/bases/service/media/filesystem.ts
function relativeMediaPath(value) {
  requireMedia(
    typeof value === "string" && value.length > 0 && value.length <= 2048 && !value.startsWith("/") && !value.includes(String.fromCharCode(92)),
    "path",
    "A relative normalized media path is required"
  );
  for (const part of value.split("/")) {
    requireMedia(
      part.length > 0 && part.length <= 255 && part !== "." && part !== ".." && !/[ .]$/.test(part) && !/[<>:"|?*]/.test(part) && ![...part].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part),
      "path",
      "Unsafe media path component"
    );
  }
  return value;
}
var sameFile, sameInode, codeOf2, NativeMediaFiles;
var init_filesystem = __esm({
  "../../src/platform/bases/service/media/filesystem.ts"() {
    "use strict";
    init_sign();
    init_image_headers();
    init_protocol();
    sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
    sameInode = (a, b) => a.dev === b.dev && a.ino === b.ino;
    codeOf2 = (error) => error?.code ?? "";
    NativeMediaFiles = class {
      #fs;
      #path;
      #root;
      #canonical;
      constructor(root, fs3, path3) {
        requireMedia(path3.isAbsolute(root), "path", "The media filesystem root must be absolute");
        this.#root = path3.resolve(root);
        this.#fs = fs3;
        this.#path = path3;
      }
      async #checked(relative, kind, missing = false) {
        relativeMediaPath(relative);
        const rootStat = await this.#fs.lstat(this.#root);
        requireMedia(
          rootStat.isDirectory() && !rootStat.isSymbolicLink(),
          "path",
          "Media root is not a real directory"
        );
        const root = await this.#fs.realpath(this.#root);
        if (this.#canonical === void 0) this.#canonical = root;
        requireMedia(root === this.#canonical, "path", "Media root changed while transferring");
        const parts = relative.split("/");
        let current = this.#root;
        for (let index = 0; index < parts.length; index++) {
          current = this.#path.join(current, parts[index]);
          let stat;
          try {
            stat = await this.#fs.lstat(current);
          } catch (error) {
            if (missing && codeOf2(error) === "ENOENT")
              return { path: this.#path.resolve(this.#root, ...parts), stat: null };
            throw error;
          }
          requireMedia(!stat.isSymbolicLink(), "path", "Symlink or junction in a media path");
          const real = await this.#fs.realpath(current);
          const inside = this.#path.relative(root, real);
          requireMedia(
            !this.#path.isAbsolute(inside) && inside !== ".." && !inside.startsWith(`..${this.#path.sep}`),
            "path",
            "Media path leaves its filesystem root"
          );
          requireMedia(
            index < parts.length - 1 || kind === "directory" ? stat.isDirectory() : stat.isFile(),
            "path",
            "Unexpected media path type"
          );
          if (index === parts.length - 1) return { path: current, stat };
        }
        throw new MediaError("path", "Empty media path");
      }
      async read(relative, maxBytes) {
        requireMedia(
          Number.isSafeInteger(maxBytes) && maxBytes > 0 && maxBytes <= IMAGE_HEADER_LIMITS.bytes,
          "bytes",
          "Invalid bounded media read"
        );
        const checked = await this.#checked(relative, "file");
        requireMedia(
          checked.stat && checked.stat.size <= maxBytes,
          "bytes",
          "Media file exceeds the permitted size"
        );
        const handle = await this.#fs.open(checked.path, "r");
        try {
          const first = await handle.stat();
          const opened = await this.#checked(relative, "file");
          requireMedia(
            opened.stat && sameFile(checked.stat, first) && sameFile(opened.stat, first),
            "changed",
            "Media file changed before reading"
          );
          const bytes = new Uint8Array(Number(first.size));
          let offset = 0;
          while (offset < bytes.length) {
            const part = await handle.read(bytes, offset, bytes.length - offset, offset);
            requireMedia(part.bytesRead > 0, "changed", "Media file shrank while reading");
            offset += part.bytesRead;
          }
          const extra = await handle.read(new Uint8Array(1), 0, 1, offset);
          const last = await handle.stat(), current = await this.#checked(relative, "file");
          requireMedia(
            extra.bytesRead === 0 && current.stat && sameFile(first, last) && sameFile(last, current.stat),
            "changed",
            "Media file changed while reading"
          );
          return bytes;
        } finally {
          await handle.close();
        }
      }
      async revision(relative) {
        const { stat } = await this.#checked(relative, "file");
        requireMedia(stat, "source", "Missing media file");
        return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].map(String).join(":");
      }
      async #directory(relative, check) {
        const parts = relativeMediaPath(relative).split("/");
        for (let n = 1; n <= parts.length; n++) {
          const part = parts.slice(0, n).join("/");
          const checked = await this.#checked(part, "directory", true);
          if (!checked.stat) {
            check();
            try {
              await this.#fs.mkdir(checked.path);
            } catch (error) {
              if (codeOf2(error) !== "EEXIST") throw error;
            }
          }
          await this.#checked(part, "directory");
        }
      }
      async materialize(directory, ref, bytes, check) {
        requireMedia(
          bytes.byteLength === ref.bytes && await sha256Hex(bytes) === ref.sha256,
          "hash",
          "Materialization requires the verified original bytes"
        );
        check();
        await this.#directory(directory, check);
        const final = relativeMediaPath(`${directory}/${ref.sha256}.${extensionOf(ref.mime)}`);
        const current = await this.#checked(final, "file", true);
        if (current.stat) {
          const existing = await this.read(final, IMAGE_HEADER_LIMITS.bytes);
          requireMedia(
            await sha256Hex(existing) === ref.sha256,
            "conflict",
            "The destination contains different bytes; it was left unchanged"
          );
          check();
          return { path: final, created: false };
        }
        const temporary = relativeMediaPath(
          `${directory}/.buba-media-${ref.sha256}-${toHex(crypto.getRandomValues(new Uint8Array(16)))}.part`
        );
        const target = await this.#checked(temporary, "file", true);
        check();
        const handle = await this.#fs.open(target.path, "wx", 384);
        let made = null;
        try {
          made = await handle.stat();
          check();
          await handle.writeFile(bytes);
          await handle.sync();
          made = await handle.stat();
          await handle.close();
          const from = await this.#checked(temporary, "file");
          requireMedia(from.stat && sameFile(from.stat, made), "changed", "Temporary media file was replaced");
          requireMedia(
            await sha256Hex(await this.read(temporary, IMAGE_HEADER_LIMITS.bytes)) === ref.sha256,
            "hash",
            "Temporary media bytes changed"
          );
          const to = await this.#checked(final, "file", true);
          check();
          let created = false;
          try {
            await this.#fs.link(from.path, to.path);
            created = true;
          } catch (error) {
            if (codeOf2(error) !== "EEXIST") throw error;
          }
          requireMedia(
            await sha256Hex(await this.read(final, IMAGE_HEADER_LIMITS.bytes)) === ref.sha256,
            "conflict",
            "The destination contains different bytes; it was left unchanged"
          );
          check();
          return { path: final, created };
        } finally {
          await handle.close().catch(() => {
          });
          try {
            const now = await this.#checked(temporary, "file");
            if (made && now.stat && sameInode(made, now.stat)) {
              const partial = await this.read(temporary, bytes.byteLength);
              if (partial.every((value, index) => value === bytes[index])) {
                const fresh = await this.#checked(temporary, "file");
                if (fresh.stat && sameFile(now.stat, fresh.stat)) await this.#fs.unlink(fresh.path);
              }
            }
          } catch {
          }
        }
      }
    };
  }
});

// ../../src/core/bases/ids.ts
var init_ids = __esm({
  "../../src/core/bases/ids.ts"() {
    "use strict";
  }
});

// ../../src/core/bases/log/value.ts
function isLogTime(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const ms = Date.parse(value);
  return !Number.isNaN(ms) && new Date(ms).toISOString() === value;
}
var LINE_MAX;
var init_value = __esm({
  "../../src/core/bases/log/value.ts"() {
    "use strict";
    init_types();
    LINE_MAX = 8 * 1024;
  }
});

// ../../src/core/link/canonical.ts
var init_canonical = __esm({
  "../../src/core/link/canonical.ts"() {
    "use strict";
  }
});

// ../../src/core/link/status-anchor.ts
var init_status_anchor = __esm({
  "../../src/core/link/status-anchor.ts"() {
    "use strict";
    init_value();
    init_canonical();
    init_sign();
  }
});

// ../../src/core/link/github-proof.ts
var GITHUB_OBSERVATION_BYTES_MAX;
var init_github_proof = __esm({
  "../../src/core/link/github-proof.ts"() {
    "use strict";
    init_value();
    init_types();
    init_canonical();
    init_pair_link();
    init_sign();
    init_status_anchor();
    GITHUB_OBSERVATION_BYTES_MAX = 1024 * 1024;
  }
});

// ../../src/core/bases/log/line.ts
var init_line = __esm({
  "../../src/core/bases/log/line.ts"() {
    "use strict";
    init_types();
    init_ids();
    init_github_proof();
    init_canonical();
    init_value();
    init_value();
  }
});

// ../../src/core/link/features.ts
function intersectCapabilities(local, remote) {
  if (!Array.isArray(local) || !Array.isArray(remote)) return [];
  return KNOWN_CAPABILITIES.filter((capability) => local.includes(capability) && remote.includes(capability));
}
function readImagesConsent(raw) {
  return object2(raw) && raw.v === 1 && typeof raw.on === "boolean" && isLogTime(raw.at) && isWireId(raw.space) && isWireId(raw.epoch) ? { v: 1, on: raw.on, at: raw.at, space: raw.space, epoch: raw.epoch } : null;
}
function readFeaturePolicy(raw) {
  if (!object2(raw) || raw.v !== FEATURE_POLICY_VERSION || !isWireId(raw.base) || typeof raw.on !== "boolean" || !isLogTime(raw.at) || !isDeviceId(raw.dev))
    return null;
  return { ...raw, v: 1, base: raw.base, on: raw.on, at: raw.at, dev: raw.dev };
}
function readConfigAck(raw) {
  if (!object2(raw) || Object.keys(raw).length !== 5 || !isWireId(raw.base) || !isLogTime(raw.at) || !hash(raw.digest) || typeof raw.images !== "boolean" || !isWireId(raw.epoch))
    return null;
  return { base: raw.base, at: raw.at, digest: raw.digest, images: raw.images, epoch: raw.epoch };
}
function configAckMatches(actual, expected) {
  const ack = readConfigAck(actual), wanted = readConfigAck(expected);
  return !!ack && !!wanted && ack.base === wanted.base && ack.at === wanted.at && ack.digest === wanted.digest && ack.images === wanted.images && ack.epoch === wanted.epoch;
}
function imagesAllowed(raw, base, context) {
  const policy = readFeaturePolicy(raw);
  const images = policy && readImagesConsent(policy.images);
  return !!policy && policy.base === base.id && base.agents === true && policy.on && !!images && images.on && images.at === policy.at && images.space === context.space && images.epoch === context.epoch;
}
var KNOWN_CAPABILITIES, FEATURE_POLICY_VERSION, object2, hash;
var init_features = __esm({
  "../../src/core/link/features.ts"() {
    "use strict";
    init_value();
    init_types();
    init_wire_id();
    init_canonical();
    KNOWN_CAPABILITIES = [
      "github-v1",
      "github-history-witness-v1",
      "images-v1",
      "op-v2",
      "linear-source-v1",
      "milestones-v1"
    ];
    FEATURE_POLICY_VERSION = 1;
    object2 = (value) => !!value && typeof value === "object" && !Array.isArray(value);
    hash = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
  }
});

// ../../src/platform/bases/service/media/access.ts
function mediaGrant(snapshot, scope) {
  const { pair, verifiedStatus: status, expectedConfigAck: expected } = snapshot;
  if (!pair?.on || snapshot.connection === "off") return "pair";
  if (!status || status.pair !== pair.id || status.space !== pair.space) return "epoch";
  if (!intersectCapabilities(snapshot.localCapabilities, status.capabilities).includes("images-v1"))
    return "capability";
  const policy = readFeaturePolicy(snapshot.policy);
  if (snapshot.base.id !== scope.base || !policy || !imagesAllowed(
    policy,
    { id: snapshot.base.id, ...snapshot.base.agents === true ? { agents: true } : {} },
    { space: status.space, epoch: status.epoch }
  ))
    return "access";
  if (!expected || !expected.images || expected.base !== scope.base || expected.at !== policy.at || expected.epoch !== status.epoch || !configAckMatches(status.configAck, expected))
    return "unconfirmed";
  let limits;
  try {
    limits = readMediaLimits2(status.limits);
  } catch {
    return "unconfirmed";
  }
  return {
    pair: pair.id,
    space: pair.space,
    epoch: status.epoch,
    generation: snapshot.generation,
    consentAt: policy.at,
    digest: expected.digest,
    limits
  };
}
function sameGrant(a, b) {
  return a.pair === b.pair && a.space === b.space && a.epoch === b.epoch && a.generation === b.generation && a.consentAt === b.consentAt && a.digest === b.digest && JSON.stringify(a.limits) === JSON.stringify(b.limits);
}
var MediaAccess;
var init_access = __esm({
  "../../src/platform/bases/service/media/access.ts"() {
    "use strict";
    init_features();
    init_protocol();
    MediaAccess = class {
      #port;
      #grantReader;
      #stops = /* @__PURE__ */ new Map();
      constructor(port, grantReader = mediaGrant) {
        this.#port = port;
        this.#grantReader = grantReader;
      }
      stop(base) {
        this.#stops.set(base, (this.#stops.get(base) ?? 0) + 1);
      }
      version(base) {
        return this.#stops.get(base) ?? 0;
      }
      online(scope) {
        return this.#port.current(scope).connection === "on";
      }
      current(scope) {
        return this.#read(this.#port.current(scope), scope);
      }
      async acquire(scope) {
        const generation = this.version(scope.base);
        const fresh = this.#read(await this.#port.refresh(scope), scope);
        if (generation !== this.version(scope.base))
          throw new MediaError("stopped", "Image access changed while reading policy");
        this.assert(scope, fresh, generation);
        return fresh;
      }
      assert(scope, wanted, stoppedAt) {
        if (stoppedAt !== this.version(scope.base) || !sameGrant(this.current(scope), wanted))
          throw new MediaError("stopped", "Image access, pair or service epoch changed");
      }
      async refresh(scope, wanted, stoppedAt) {
        const now = this.#read(await this.#port.refresh(scope), scope);
        this.assert(scope, wanted, stoppedAt);
        if (!sameGrant(now, wanted)) throw new MediaError("stopped", "Image access changed before transfer");
      }
      revocationPending(scope) {
        const s = this.#port.current(scope), expected = s.expectedConfigAck;
        return !!expected && expected.images === false && (expected.base !== scope.base || !s.verifiedStatus || s.verifiedStatus.pair !== s.pair?.id || s.verifiedStatus.space !== s.pair?.space || s.verifiedStatus.epoch !== expected.epoch || !configAckMatches(s.verifiedStatus.configAck, expected));
      }
      #read(snapshot, scope) {
        const result2 = this.#grantReader(snapshot, scope);
        if (typeof result2 === "string") throw new MediaError(result2, `Image transfer stopped: ${result2}`);
        return result2;
      }
    };
  }
});

// media/runtime.ts
function agentMediaGrant(snapshot, scope) {
  const { pair, verifiedStatus: status, expectedConfigAck: expected, policy } = snapshot;
  if (!pair?.on || snapshot.connection === "off") return "pair";
  if (!status || status.pair !== pair.id || status.space !== pair.space) return "epoch";
  if (!intersectCapabilities(snapshot.localCapabilities, status.capabilities).includes("images-v1"))
    return "capability";
  if (snapshot.base.id !== scope.base || snapshot.base.agents !== true || !object(policy) || policy.v !== 1 || !Array.isArray(policy.features) || !policy.features.includes("images-v1") || !object(policy.images) || policy.images.acknowledged !== true || !isLogTime(policy.images.consentAt) || !hashId(policy.images.configDigest) || policy.images.epoch !== status.epoch)
    return "access";
  if (!expected || expected.base !== scope.base || expected.at !== policy.images.consentAt || expected.digest !== policy.images.configDigest || expected.images !== true || expected.epoch !== status.epoch || !configAckMatches(status.configAck, expected))
    return "unconfirmed";
  try {
    const limits = readMediaLimits2(policy.limits);
    if (JSON.stringify(limits) !== JSON.stringify(readMediaLimits2(status.limits))) return "unconfirmed";
    return {
      pair: pair.id,
      space: pair.space,
      epoch: status.epoch,
      generation: snapshot.generation,
      consentAt: expected.at,
      digest: expected.digest,
      limits
    };
  } catch {
    return "unconfirmed";
  }
}
var AgentMediaRuntime;
var init_runtime = __esm({
  "media/runtime.ts"() {
    "use strict";
    init_client();
    init_bundle();
    init_line();
    init_features();
    init_access();
    init_protocol();
    AgentMediaRuntime = class {
      #client;
      #capabilities;
      #states = /* @__PURE__ */ new Map();
      #started = /* @__PURE__ */ new Map();
      #applied = /* @__PURE__ */ new Map();
      #closed = false;
      constructor(client, localCapabilities = void 0) {
        this.#client = {
          ...client,
          env: { ...client.env },
          ...client.backoff ? { backoff: [...client.backoff] } : {}
        };
        this.#capabilities = Array.isArray(localCapabilities) ? [...localCapabilities] : void 0;
      }
      access() {
        return new MediaAccess(this, agentMediaGrant);
      }
      async identity() {
        if (this.#closed) throw new MediaError("stopped", "The agent media runtime is closed");
        const bundle = parseBundle(this.#client.env.BUBA_AGENTS), role = this.#client.role?.toLowerCase();
        if (!bundle.ok || !isAgentRole(role)) throw new MediaError("pair", "Invalid agent media identity");
        const signer = await roleSigner(bundle.bundle, role);
        if (!signer || this.#closed) throw new MediaError("pair", "Unavailable agent media identity");
        return {
          signerId: signer.id,
          space: bundle.bundle.address.space,
          service: bundle.bundle.address.url,
          fingerprint: bundle.bundle.fingerprint
        };
      }
      attachmentCapable(scope) {
        const state = this.current(scope), status = state.verifiedStatus;
        return !this.#closed && typeof agentMediaGrant(state, scope) !== "string" && !!status && intersectCapabilities(state.localCapabilities, status.capabilities).includes("op-v2");
      }
      async link(input, guard) {
        if (!this.attachmentCapable(input))
          throw new MediaError("capability", "Native image attachment is not negotiated", true);
        let preparationError;
        const result2 = await callSigned({
          ...this.#client,
          endpoint: { kind: "attachment", name: "image-link" },
          input: { ...input },
          prepare: async () => {
            try {
              await guard.prepare();
              if (!this.attachmentCapable(input))
                throw new MediaError("capability", "Native image attachment is no longer negotiated", true);
            } catch (error) {
              preparationError = error;
              throw error;
            }
          },
          canSend: () => !this.#closed && this.attachmentCapable(input) && guard.canSend()
        });
        if (preparationError) throw preparationError;
        if (result2.exit !== 0) {
          const error = object(result2.out.error) && typeof result2.out.error.code === "string" ? result2.out.error.code : "answer";
          throw new MediaError(
            error,
            "The signed image-link command was not acknowledged",
            ["unreachable", "unavailable", "rate-limit", "quota"].includes(error),
            {
              reason: typeof result2.out.reason === "string" ? result2.out.reason : void 0,
              limit: typeof result2.out.limit === "number" ? result2.out.limit : void 0
            }
          );
        }
        return result2.out;
      }
      stop() {
        this.#closed = true;
        for (const state of this.#states.values()) {
          state.connection = "off";
          if (state.pair) state.pair.on = false;
          state.generation += ":closed";
        }
      }
      current(scope) {
        return structuredClone(
          this.#states.get(scope.base) ?? {
            pair: null,
            generation: "unverified",
            localCapabilities: this.#capabilities,
            verifiedStatus: null,
            base: { id: scope.base },
            policy: null,
            expectedConfigAck: null,
            connection: "off"
          }
        );
      }
      async refresh(scope) {
        if (this.#closed || !mediaScopeId(scope.base) || !mediaScopeId(scope.row))
          throw new MediaError("stopped", "The media runtime is closed or its scope is invalid");
        const sequence = (this.#started.get(scope.base) ?? 0) + 1;
        this.#started.set(scope.base, sequence);
        const bundle = parseBundle(this.#client.env.BUBA_AGENTS);
        const asked = this.#client.role?.toLowerCase();
        if (!bundle.ok || !isAgentRole(asked))
          throw new MediaError("pair", "The media client has no valid role bundle");
        const signer = await roleSigner(bundle.bundle, asked);
        if (!signer) throw new MediaError("pair", "The media role key is unavailable");
        const result2 = await callSigned({
          ...this.#client,
          endpoint: { kind: "operation", name: "bases" },
          input: { base: scope.base },
          canSend: () => !this.#closed
        });
        if (this.#closed) throw new MediaError("stopped", "The media runtime closed during the base read");
        if (result2.exit !== 0)
          throw new MediaError("offline", "The existing signed base read did not confirm image access", true);
        const entries = Array.isArray(result2.out.bases) ? result2.out.bases.filter(object) : [];
        const matches = entries.filter((entry2) => entry2.id === scope.base);
        const entry = matches.length === 1 ? matches[0] : null;
        const media = entry && object(entry.media) ? entry.media : null;
        const images = media && object(media.images) ? media.images : null;
        const valid2 = !!media && media.v === 1 && Array.isArray(media.features) && images?.acknowledged === true && isLogTime(images.consentAt) && mediaId(images.epoch) && hashId(images.configDigest);
        const ack = valid2 ? {
          base: scope.base,
          at: images.consentAt,
          digest: images.configDigest,
          images: true,
          epoch: images.epoch
        } : null;
        const pair = { id: signer.id, space: bundle.bundle.address.space, on: true };
        const snapshot = {
          pair,
          generation: JSON.stringify([
            signer.id,
            bundle.bundle.address.url,
            bundle.bundle.fingerprint,
            ack,
            media?.limits,
            result2.out.capabilities
          ]),
          localCapabilities: this.#capabilities,
          verifiedStatus: valid2 ? {
            pair: signer.id,
            space: pair.space,
            epoch: ack.epoch,
            capabilities: result2.out.capabilities,
            configAck: ack,
            limits: media.limits
          } : null,
          base: { id: scope.base, agents: entry?.agents === true },
          policy: media,
          expectedConfigAck: ack,
          connection: "on"
        };
        const previous = this.#states.get(scope.base);
        if ((this.#applied.get(scope.base) ?? 0) > sequence) {
          if (previous?.generation === snapshot.generation) return structuredClone(previous);
          throw new MediaError("stopped", "A newer signed base context superseded this read");
        }
        this.#applied.set(scope.base, sequence);
        this.#states.set(scope.base, snapshot);
        return structuredClone(snapshot);
      }
    };
  }
});

// ../../src/platform/bases/service/media/checkpoint-state.ts
function valid(record) {
  requireMedia(
    object(record) && record.v === 1 && hashId(record.sha256) && mediaMime(record.mime) && Number.isSafeInteger(record.bytes) && record.bytes > 0 && record.bytes <= IMAGE_HEADER_LIMITS.bytes,
    "cache",
    "Unknown or malformed media checkpoint"
  );
  requireMedia(
    Number.isSafeInteger(record.chunkBytes) && record.chunkBytes > 0 && record.chunkBytes <= MEDIA_CHUNK_BYTES,
    "cache",
    "Invalid checkpoint chunk limit"
  );
  requireMedia(
    Array.isArray(record.done) && record.done.length <= chunkCount(record.bytes, record.chunkBytes) && new Set(record.done).size === record.done.length && record.done.every(
      (n) => Number.isSafeInteger(n) && n >= 0 && n < chunkCount(record.bytes, record.chunkBytes)
    ),
    "cache",
    "Invalid checkpoint chunk indexes"
  );
  requireMedia(
    object(record.grant) && typeof record.grant.pair === "string" && typeof record.grant.generation === "string",
    "cache",
    "Missing checkpoint authority identity"
  );
  if (record.fileRevisions !== void 0)
    requireMedia(
      object(record.fileRevisions) && Object.keys(record.fileRevisions).length <= 32 && Object.entries(record.fileRevisions).every(
        ([key, value]) => key.length <= 2048 && typeof value === "string" && value.length <= 1e3
      ),
      "cache",
      "Invalid local file revision bindings"
    );
  if (record.ref !== void 0) {
    const ref = readMediaRef(record.ref);
    requireMedia(
      ref.base === record.base && ref.row === record.row && ref.sha256 === record.sha256 && ref.bytes === record.bytes && ref.mime === record.mime,
      "cache",
      "Cached manifest disagrees with its transfer"
    );
  }
}
var checkpointId;
var init_checkpoint_state = __esm({
  "../../src/platform/bases/service/media/checkpoint-state.ts"() {
    "use strict";
    init_protocol();
    init_image_headers();
    checkpointId = (key) => JSON.stringify([key.space, key.epoch, key.base, key.row, key.sha256, key.uploadId]);
  }
});

// media/handoff.ts
function validateImageHandoff(raw) {
  requireMedia(
    object(raw) && raw.v === 1 && object(raw.identity) && typeof raw.identity.signerId === "string" && typeof raw.identity.space === "string" && typeof raw.identity.service === "string" && typeof raw.identity.fingerprint === "string" && hashId(raw.print) && hashId(raw.sha256) && mediaMime(raw.mime),
    "cache",
    "Unknown or malformed image handoff checkpoint"
  );
  const command = readImageLinkInput({ ...raw.command, ref: raw.ref?.id ?? "pending-ref" });
  requireMedia(command.ok && command.input.idem === raw.idem, "cache", "Invalid image handoff command");
  if (raw.ref) readMediaRef(raw.ref);
}
var handoffKey;
var init_handoff = __esm({
  "media/handoff.ts"() {
    "use strict";
    init_image_command();
    init_protocol();
    handoffKey = (identity, idem) => JSON.stringify([identity.service, identity.fingerprint, identity.space, identity.signerId, idem]);
  }
});

// media/checkpoints.ts
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs/promises";
import path from "node:path";
var RECORDS_MAX, CHUNK_BYTES_MAX, SqliteMediaCheckpoints;
var init_checkpoints = __esm({
  "media/checkpoints.ts"() {
    "use strict";
    init_checkpoint_state();
    init_filesystem();
    init_protocol();
    init_sign();
    init_handoff();
    RECORDS_MAX = 256;
    CHUNK_BYTES_MAX = 64 * 1024 * 1024;
    SqliteMediaCheckpoints = class _SqliteMediaCheckpoints {
      #db;
      constructor(db) {
        this.#db = db;
      }
      static async open(root) {
        requireMedia(path.isAbsolute(root), "cache", "The agent media cache root must be explicit and absolute");
        await fs.mkdir(root, { recursive: true, mode: 448 });
        const stat = await fs.lstat(root);
        requireMedia(
          stat.isDirectory() && !stat.isSymbolicLink(),
          "cache",
          "Agent cache root must be a real directory"
        );
        const canonical = await fs.realpath(root), files = new NativeMediaFiles(canonical, fs, path);
        const marker = ".buba-agent-media.json";
        let identity;
        try {
          const value = JSON.parse(
            new TextDecoder("utf-8", { fatal: true }).decode(await files.read(marker, 4096))
          );
          requireMedia(
            value.v === 1 && value.kind === "buba-agent-media-cache" && typeof value.id === "string" && /^[a-f0-9]{32}$/.test(value.id),
            "cache",
            "Unknown agent cache metadata was preserved"
          );
          identity = value.id;
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
          identity = toHex(crypto.getRandomValues(new Uint8Array(16)));
          const handle = await fs.open(path.join(canonical, marker), "wx", 384);
          try {
            await handle.writeFile(JSON.stringify({ v: 1, kind: "buba-agent-media-cache", id: identity }));
            await handle.sync();
          } finally {
            await handle.close();
          }
        }
        const filename = path.join(canonical, "transfers.sqlite");
        let existing = false;
        try {
          const item = await fs.lstat(filename);
          requireMedia(
            item.isFile() && !item.isSymbolicLink() && item.size <= 128 * 1024 * 1024,
            "cache",
            "Unexpected agent cache file was preserved"
          );
          existing = item.size > 0;
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
        if (existing) {
          const probe = new DatabaseSync(filename, { readOnly: true });
          try {
            const tables = probe.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
            if (tables.length) {
              const owner = probe.prepare("SELECT value FROM media_meta WHERE name='owner'").get();
              requireMedia(owner?.value === identity, "cache", "A foreign or unknown database was preserved");
            }
          } finally {
            probe.close();
          }
        }
        const db = new DatabaseSync(filename);
        try {
          db.exec(
            "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=2500; PRAGMA journal_size_limit=4194304;"
          );
          db.exec(
            "BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS media_meta(name TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS media_records(id TEXT PRIMARY KEY,body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS media_chunks(id TEXT NOT NULL,n INTEGER NOT NULL,data BLOB NOT NULL,PRIMARY KEY(id,n)); CREATE TABLE IF NOT EXISTS media_handoffs(id TEXT PRIMARY KEY,body TEXT NOT NULL);"
          );
          db.prepare("INSERT OR IGNORE INTO media_meta(name,value) VALUES ('owner',?)").run(identity);
          db.exec("COMMIT");
          await fs.chmod(filename, 384);
          return new _SqliteMediaCheckpoints(db);
        } catch (error) {
          try {
            db.exec("ROLLBACK");
          } catch {
          }
          db.close();
          throw error;
        }
      }
      async close() {
        this.#db.close();
      }
      #record(id) {
        const row = this.#db.prepare("SELECT body FROM media_records WHERE id=?").get(id);
        if (!row) return null;
        const record = JSON.parse(String(row.body));
        valid(record);
        return record;
      }
      #transaction(work) {
        this.#db.exec("BEGIN IMMEDIATE");
        try {
          const value = work();
          this.#db.exec("COMMIT");
          return value;
        } catch (error) {
          this.#db.exec("ROLLBACK");
          throw error;
        }
      }
      async get(key) {
        return this.#record(checkpointId(key));
      }
      async put(record) {
        valid(record);
        const body = JSON.stringify(record);
        requireMedia(
          new TextEncoder().encode(body).byteLength <= 128 * 1024,
          "cache",
          "Media checkpoint metadata exceeds its local bound"
        );
        this.#transaction(() => {
          const id = checkpointId(record), existing = this.#record(id);
          const count = Number(this.#db.prepare("SELECT COUNT(*) AS n FROM media_records").get().n);
          if (!existing && count >= RECORDS_MAX) {
            const ready = this.#db.prepare("SELECT id FROM media_records ORDER BY rowid").all().find((row) => {
              const item = this.#record(String(row.id));
              return item?.direction === "upload" && item.ref;
            });
            requireMedia(ready, "cache", "Local pending media checkpoint capacity reached");
            this.#db.prepare("DELETE FROM media_chunks WHERE id=?").run(String(ready.id));
            this.#db.prepare("DELETE FROM media_records WHERE id=?").run(String(ready.id));
          }
          this.#db.prepare(
            "INSERT INTO media_records(id,body) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body"
          ).run(id, body);
        });
      }
      async list(base) {
        const rows = this.#db.prepare("SELECT id FROM media_records ORDER BY id").all();
        return rows.map((row) => this.#record(String(row.id))).filter((record) => base === void 0 || record.base === base);
      }
      async chunk(key, index) {
        const row = this.#db.prepare("SELECT data FROM media_chunks WHERE id=? AND n=?").get(checkpointId(key), index);
        return row?.data instanceof Uint8Array ? new Uint8Array(row.data) : null;
      }
      async putChunk(key, index, bytes) {
        this.#transaction(() => {
          const id = checkpointId(key), record = this.#record(id);
          requireMedia(
            record && Number.isSafeInteger(index) && index >= 0 && index < chunkCount(record.bytes, record.chunkBytes) && bytes.byteLength === chunkLength(record.bytes, index, record.chunkBytes),
            "cache",
            "Cached chunk disagrees with its transfer"
          );
          const old = Number(
            this.#db.prepare("SELECT length(data) AS n FROM media_chunks WHERE id=? AND n=?").get(id, index)?.n ?? 0
          );
          const total = Number(this.#db.prepare("SELECT COALESCE(SUM(length(data)),0) AS n FROM media_chunks").get().n) - old + bytes.byteLength;
          requireMedia(total <= CHUNK_BYTES_MAX, "cache", "Local media chunk capacity reached");
          this.#db.prepare(
            "INSERT INTO media_chunks(id,n,data) VALUES (?,?,?) ON CONFLICT(id,n) DO UPDATE SET data=excluded.data"
          ).run(id, index, bytes);
        });
      }
      async drop(key) {
        this.#transaction(() => {
          const id = checkpointId(key);
          this.#db.prepare("DELETE FROM media_chunks WHERE id=?").run(id);
          this.#db.prepare("DELETE FROM media_records WHERE id=?").run(id);
        });
      }
      async getHandoff(identity, idem) {
        const row = this.#db.prepare("SELECT body FROM media_handoffs WHERE id=?").get(handoffKey(identity, idem));
        if (!row) return null;
        const value = JSON.parse(String(row.body));
        validateImageHandoff(value);
        requireMedia(
          handoffKey(value.identity, value.idem) === handoffKey(identity, idem),
          "cache",
          "Image handoff identity changed"
        );
        return value;
      }
      async putHandoff(record) {
        validateImageHandoff(record);
        const body = JSON.stringify(record), id = handoffKey(record.identity, record.idem);
        requireMedia(
          new TextEncoder().encode(body).byteLength <= 128 * 1024,
          "cache",
          "Image handoff exceeds its local metadata bound"
        );
        this.#transaction(() => {
          const old = this.#db.prepare("SELECT body FROM media_handoffs WHERE id=?").get(id);
          if (old) {
            const previous = JSON.parse(String(old.body));
            validateImageHandoff(previous);
            requireMedia(
              previous.print === record.print,
              "conflict",
              "An idempotency key cannot replace a different image intent"
            );
          }
          const count = Number(this.#db.prepare("SELECT COUNT(*) AS n FROM media_handoffs").get().n);
          if (!old && count >= RECORDS_MAX) {
            const completed = this.#db.prepare("SELECT id,body FROM media_handoffs ORDER BY rowid").all().find((row) => {
              const item = JSON.parse(String(row.body));
              validateImageHandoff(item);
              return item.receipt?.queued === true;
            });
            requireMedia(completed, "cache", "Local pending image handoff capacity reached");
            this.#db.prepare("DELETE FROM media_handoffs WHERE id=?").run(String(completed.id));
          }
          this.#db.prepare(
            "INSERT INTO media_handoffs(id,body) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body"
          ).run(id, body);
        });
      }
    };
  }
});

// ../../src/platform/bases/ui/file-transfer-state.ts
var transferIdentity, FileTransferStates;
var init_file_transfer_state = __esm({
  "../../src/platform/bases/ui/file-transfer-state.ts"() {
    "use strict";
    transferIdentity = (state) => JSON.stringify([
      state.base,
      state.row,
      state.slot,
      state.direction,
      state.direction === "upload" ? state.file ?? null : null
    ]);
    FileTransferStates = class {
      #states = /* @__PURE__ */ new Map();
      #listeners = /* @__PURE__ */ new Set();
      set(state) {
        this.#states.set(transferIdentity(state), structuredClone(state));
        for (const listener of [...this.#listeners]) listener();
      }
      get(key) {
        const state = this.#states.get(transferIdentity(key));
        return state ? structuredClone(state) : null;
      }
      list(base) {
        return [...this.#states.values()].filter((s) => s.base === base).map((s) => structuredClone(s));
      }
      stop(base, revokePending) {
        for (const [key, state] of this.#states)
          if (state.base === base)
            this.#states.set(key, {
              ...state,
              phase: "stopped",
              reason: "access",
              revokePending,
              ref: void 0
            });
        for (const listener of [...this.#listeners]) listener();
      }
      subscribe(listener) {
        this.#listeners.add(listener);
        return () => this.#listeners.delete(listener);
      }
    };
  }
});

// ../../src/platform/bases/service/media/engine.ts
var denied, unsupported, scopeCheck, MediaTransfers;
var init_engine = __esm({
  "../../src/platform/bases/service/media/engine.ts"() {
    "use strict";
    init_sign();
    init_image_headers();
    init_file_transfer_state();
    init_access();
    init_filesystem();
    init_protocol();
    denied = /* @__PURE__ */ new Set(["access", "pair", "epoch", "capability", "stopped", "withheld", "forbidden"]);
    unsupported = /* @__PURE__ */ new Set([
      "unsupported",
      "mismatch",
      "malformed",
      "bytes",
      "dimensions",
      "pixels",
      "frames"
    ]);
    scopeCheck = (scope) => requireMedia(mediaScopeId(scope.base) && mediaScopeId(scope.row), "scope", "Invalid media scope");
    MediaTransfers = class {
      states;
      #deps;
      #inflight = /* @__PURE__ */ new Map();
      #active = 0;
      #closed = false;
      constructor(deps) {
        this.#deps = deps;
        this.states = deps.states ?? new FileTransferStates();
      }
      observeDiscovery(discovery) {
        for (const source of discovery.held)
          this.states.set({
            base: source.base,
            row: source.row,
            slot: source.slot,
            file: source.path,
            direction: "upload",
            phase: source.reason === "unsupported" ? "unsupported" : "stopped",
            doneBytes: 0,
            totalBytes: 0,
            reason: source.reason,
            retryable: false
          });
      }
      put(source) {
        return this.#once(
          JSON.stringify([
            "put",
            source.base,
            source.row,
            source.slot,
            source.path,
            source.name,
            source.mime,
            source.requestId ?? null,
            source.revision
          ]),
          () => this.#put(source)
        );
      }
      get(scope, refId, expected) {
        scope = { base: scope.base, row: scope.row };
        expected = expected ? { sha256: expected.sha256, slot: expected.slot } : void 0;
        return this.#once(
          JSON.stringify(["get", scope.base, scope.row, refId, expected]),
          () => this.#get(scope, refId, expected)
        );
      }
      prepareOperation(input, slotProof) {
        input = {
          base: input.base,
          row: input.row,
          oid: input.oid,
          mediaId: input.mediaId,
          sha256: input.sha256,
          slot: input.slot
        };
        if (!mediaId(input.oid)) return Promise.resolve({ ok: false, code: "scope", retryable: false });
        return this.#once(
          JSON.stringify(["stage", input.base, input.row, input.oid, input.mediaId, input.sha256, input.slot]),
          () => this.#get(
            input,
            input.mediaId,
            { sha256: input.sha256, slot: input.slot },
            { oid: input.oid, slotProof }
          )
        );
      }
      /** Current direct attachment→committed ref cache. No remote hash probe; a miss goes through put(). */
      async reference(source) {
        scopeCheck(source);
        const version = this.#deps.access.version(source.base), grant = await this.#deps.access.acquire(source);
        await this.#deps.sources.confirm(source);
        const revision = await this.#deps.files.revision(source.path);
        const records = await this.#deps.checkpoints.list(source.base);
        this.#deps.access.assert(source, grant, version);
        requireMedia(
          this.#deps.sources.current(source),
          "source",
          "The attachment changed while reading its mapping"
        );
        const found = records.find(
          (record) => record.direction === "upload" && record.ref && record.row === source.row && record.space === grant.space && record.epoch === grant.epoch && record.grant.pair === grant.pair && record.grant.consentAt === grant.consentAt && record.grant.digest === grant.digest && record.mime === source.mime && record.name === source.name && record.fileRevisions?.[source.path] === revision && (record.slot === source.slot || source.slot === "inline" && record.slot === `inline:${record.sha256}`)
        );
        return found?.ref ? readMediaRef(found.ref) : null;
      }
      #once(key, work) {
        const prior = this.#inflight.get(key);
        if (prior) return prior;
        const promise = work().finally(() => {
          if (this.#inflight.get(key) === promise) this.#inflight.delete(key);
        });
        this.#inflight.set(key, promise);
        return promise;
      }
      #enter(grant, scope, requireOnline = true) {
        requireMedia(!this.#closed, "stopped", "Image transfer runtime is closed");
        if (requireOnline && !this.#deps.access.online(scope))
          throw new MediaError("offline", "Image transfer waits for a connection", true);
        if (this.#active >= Math.min(this.#deps.maxActive ?? 2, grant.limits.concurrent, grant.limits.signerConcurrent))
          throw new MediaError("local-busy", "Image transfer waits for a free local slot", true);
        this.#active++;
        return () => {
          this.#active--;
        };
      }
      #failure(state, error) {
        const code = error instanceof MediaError ? error.code : "io";
        const retryable = error instanceof MediaError ? error.retryable || ["offline", "local-busy", "source", "changed", "cache"].includes(code) : true;
        const phase = denied.has(code) ? "stopped" : unsupported.has(code) ? "unsupported" : ["offline", "unconfirmed", "local-busy"].includes(code) ? "waiting" : "error";
        const detail = error instanceof MediaError ? {
          ...error.reason ? { reason: error.reason } : {},
          ...error.limit ? { limit: error.limit } : {}
        } : {};
        this.states.set({
          ...state,
          phase,
          reason: code,
          errorCode: code,
          ...detail,
          retryable,
          ref: void 0,
          ...phase === "stopped" ? { revokePending: this.#deps.access.revocationPending(state) } : {}
        });
        return { ok: false, code, retryable, ...detail };
      }
      #guard(scope, grant, version, prepare, current) {
        const canSend = () => {
          try {
            if (this.#closed) return false;
            this.#deps.access.assert(scope, grant, version);
            return current();
          } catch {
            return false;
          }
        };
        return {
          prepare: async () => {
            requireMedia(!this.#closed, "stopped", "Image transfer runtime is closed");
            await this.#deps.access.refresh(scope, grant, version);
            await prepare();
            this.#deps.access.assert(scope, grant, version);
            requireMedia(current(), "source", "The attachment changed before transfer");
          },
          canSend
        };
      }
      async #save(record, grant, version) {
        this.#deps.access.assert(record, grant, version);
        await this.#deps.checkpoints.put(record);
        try {
          this.#deps.access.assert(record, grant, version);
        } catch (error) {
          await this.#deps.checkpoints.drop(record);
          throw error;
        }
      }
      async #ready(record, source, revision, ref, grant, version) {
        requireMedia(
          await this.#deps.files.revision(source.path) === revision,
          "changed",
          "The original changed while its commit was pending"
        );
        const prior = await this.#deps.checkpoints.get(record);
        const bindings = Object.entries(prior?.fileRevisions ?? {}).filter(([key]) => key !== source.path).slice(-31);
        await this.#save(
          { ...record, ref, fileRevisions: Object.fromEntries([...bindings, [source.path, revision]]) },
          grant,
          version
        );
      }
      async #put(source) {
        let state = {
          ...source,
          file: source.path,
          slot: source.slot,
          phase: "waiting",
          direction: "upload",
          doneBytes: 0,
          totalBytes: 0
        };
        this.states.set(state);
        let leave;
        try {
          scopeCheck(source);
          requireMedia(
            source.requestId === void 0 || /^[A-Za-z0-9_-]{8,64}$/.test(source.requestId),
            "scope",
            "Invalid explicit upload idempotency key"
          );
          const version = this.#deps.access.version(source.base), grant = await this.#deps.access.acquire(source);
          leave = this.#enter(grant, source);
          const bytes = await this.#deps.sources.read(
            source,
            Math.min(grant.limits.imageBytes, IMAGE_HEADER_LIMITS.bytes)
          );
          this.#deps.access.assert(source, grant, version);
          const checked = validateImageHeaders(bytes, source.name, source.mime);
          if (!checked.ok) throw new MediaError(checked.code, checked.detail);
          const sha2562 = await sha256Hex(bytes);
          const slot = source.slot === "inline" ? `inline:${sha2562}` : source.slot;
          const guard = this.#guard(
            source,
            grant,
            version,
            () => this.#deps.sources.confirm(source),
            () => this.#deps.sources.current(source)
          );
          const idem = source.requestId ?? await sha256Hex(
            JSON.stringify([
              "image-put-v1",
              grant.pair,
              grant.space,
              grant.epoch,
              source.base,
              source.row,
              slot,
              sha2562,
              source.name,
              source.mime,
              grant.consentAt
            ])
          );
          await guard.prepare();
          state = { ...state, phase: "transferring", totalBytes: bytes.byteLength };
          this.states.set(state);
          const begin = await this.#deps.transport.call(
            "begin",
            {
              base: source.base,
              row: source.row,
              slot,
              name: source.name,
              mime: source.mime,
              bytes: bytes.byteLength,
              sha256: sha2562,
              idem,
              consentAt: grant.consentAt
            },
            guard
          );
          this.#deps.access.assert(source, grant, version);
          requireMedia(
            object(begin) && mediaId(begin.uploadId) && Array.isArray(begin.missing),
            "answer",
            "Invalid begin answer"
          );
          const limits = readMediaLimits2(begin.limits);
          requireMedia(
            JSON.stringify(limits) === JSON.stringify(grant.limits),
            "stopped",
            "Signed media limits changed"
          );
          const count = chunkCount(bytes.byteLength, limits.chunkBytes);
          requireMedia(
            begin.missing.length <= count && new Set(begin.missing).size === begin.missing.length && begin.missing.every((n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n < count),
            "answer",
            "Invalid missing media chunk indexes"
          );
          const missing = [...begin.missing];
          let record = {
            v: 1,
            direction: "upload",
            space: grant.space,
            epoch: grant.epoch,
            base: source.base,
            row: source.row,
            slot,
            sha256: sha2562,
            uploadId: begin.uploadId,
            idem,
            grant,
            ...checked.metadata,
            chunkBytes: limits.chunkBytes,
            name: source.name,
            sourcePath: source.path,
            done: []
          };
          const match = (raw) => {
            const ref2 = readMediaRef(raw);
            requireMedia(
              ref2.base === source.base && ref2.row === source.row && ref2.slot === slot && ref2.sha256 === sha2562 && ref2.bytes === bytes.byteLength && ref2.mime === source.mime && ref2.name === source.name && ref2.width === checked.metadata.width && ref2.height === checked.metadata.height && ref2.frames === checked.metadata.frames,
              "answer",
              "Committed media manifest disagrees with the original"
            );
            return ref2;
          };
          if (begin.ref !== void 0) {
            const ref2 = match(begin.ref);
            await guard.prepare();
            const revision2 = await this.#deps.files.revision(source.path);
            requireMedia(
              await sha256Hex(
                await this.#deps.sources.read(
                  source,
                  Math.min(grant.limits.imageBytes, IMAGE_HEADER_LIMITS.bytes)
                )
              ) === sha2562,
              "changed",
              "The original changed after a prior upload"
            );
            this.#deps.access.assert(source, grant, version);
            record = { ...record, ref: ref2, done: Array.from({ length: count }, (_, n) => n) };
            await this.#ready(record, source, revision2, ref2, grant, version);
            this.#deps.access.assert(source, grant, version);
            this.states.set({ ...state, phase: "ready", doneBytes: bytes.byteLength, ref: ref2 });
            return { ok: true, ref: ref2, uploadId: record.uploadId };
          }
          record.done = Array.from({ length: count }, (_, n) => n).filter((n) => !missing.includes(n));
          await this.#save(record, grant, version);
          for (const index of missing) {
            await guard.prepare();
            const chunk2 = bytes.subarray(
              index * limits.chunkBytes,
              index * limits.chunkBytes + chunkLength(bytes.byteLength, index, limits.chunkBytes)
            );
            const hash2 = await sha256Hex(chunk2);
            const reply = await this.#deps.transport.call(
              "chunk",
              {
                uploadId: record.uploadId,
                index,
                sha256: hash2,
                data: encodeChunk(chunk2),
                idem: await sha256Hex(`${idem}:chunk:${index}:${hash2}`)
              },
              guard
            );
            this.#deps.access.assert(source, grant, version);
            requireMedia(
              object(reply) && reply.uploadId === record.uploadId && reply.index === index && reply.sha256 === hash2,
              "answer",
              "Media chunk receipt disagrees with the request"
            );
            record.done.push(index);
            await this.#save(record, grant, version);
            this.#deps.access.assert(source, grant, version);
            state = {
              ...state,
              doneBytes: record.done.reduce((sum, n) => sum + chunkLength(record.bytes, n, record.chunkBytes), 0)
            };
            this.states.set(state);
          }
          await guard.prepare();
          const revision = await this.#deps.files.revision(source.path);
          requireMedia(
            await sha256Hex(
              await this.#deps.sources.read(source, Math.min(grant.limits.imageBytes, IMAGE_HEADER_LIMITS.bytes))
            ) === sha2562,
            "changed",
            "The source image changed before commit"
          );
          await guard.prepare();
          const committed = await this.#deps.transport.call(
            "commit",
            { uploadId: record.uploadId, idem: await sha256Hex(`${idem}:commit`) },
            guard
          );
          this.#deps.access.assert(source, grant, version);
          requireMedia(object(committed), "answer", "Invalid commit answer");
          const ref = match(committed.ref);
          await this.#ready(record, source, revision, ref, grant, version);
          this.#deps.access.assert(source, grant, version);
          this.states.set({ ...state, phase: "ready", doneBytes: bytes.byteLength, ref });
          return { ok: true, ref, uploadId: record.uploadId };
        } catch (error) {
          return this.#failure(state, error);
        } finally {
          leave?.();
        }
      }
      async #get(scope, refId, expected, staged) {
        scope = { base: scope.base, row: scope.row };
        let state = {
          ...scope,
          slot: `ref:${refId}`,
          direction: "download",
          phase: "waiting",
          doneBytes: 0,
          totalBytes: 0
        };
        this.states.set(state);
        let leave;
        try {
          scopeCheck(scope);
          requireMedia(mediaId(refId), "scope", "Invalid media reference ID");
          if (expected)
            requireMedia(
              hashId(expected.sha256) && typeof expected.slot === "string" && expected.slot.length > 0 && expected.slot.length <= 400,
              "scope",
              "Invalid expected operation media identity"
            );
          const version = this.#deps.access.version(scope.base), grant = await this.#deps.access.acquire(scope);
          leave = this.#enter(grant, scope);
          const guard = this.#guard(
            scope,
            grant,
            version,
            () => this.#deps.destination.confirm(scope),
            () => this.#deps.destination.current(scope)
          );
          await guard.prepare();
          const first = await this.#deps.transport.call("read", { ...scope, refId, index: 0 }, guard);
          this.#deps.access.assert(scope, grant, version);
          requireMedia(object(first), "answer", "Invalid media read answer");
          let ref = readMediaRef(first.manifest);
          requireMedia(
            ref.base === scope.base && ref.row === scope.row && ref.id === refId && ref.bytes <= grant.limits.imageBytes,
            "answer",
            "Media reference belongs to another scope or exceeds its limit"
          );
          const acceptsSlot = (candidate) => !expected || candidate.slot === expected.slot || !!staged && expected.slot === `comment-op:${staged.oid}` && /^comment:[A-Za-z0-9_-]{1,200}$/.test(candidate.slot) && staged.slotProof?.({
            ...scope,
            mediaId: refId,
            sha256: candidate.sha256,
            expectedSlot: expected.slot,
            actualSlot: candidate.slot
          }) === true;
          const sameImage = (candidate) => sameRef({ ...candidate, slot: ref.slot }, ref) && acceptsSlot(candidate);
          requireMedia(
            !expected || expected.sha256 === ref.sha256 && acceptsSlot(ref),
            "scope",
            "The committed media does not match this operation target"
          );
          const chunkBytes = grant.limits.chunkBytes, count = chunkCount(ref.bytes, chunkBytes);
          let record = {
            ...scope,
            space: grant.space,
            epoch: grant.epoch,
            uploadId: `read:${ref.id}${staged ? `:${staged.oid}` : ""}`,
            direction: "download",
            idem: ref.id,
            grant,
            ...ref,
            chunkBytes,
            done: [],
            hashes: {},
            ref,
            ...staged ? { operationId: staged.oid } : {}
          };
          const prior = await this.#deps.checkpoints.get(record);
          if (prior && prior.direction === "download" && prior.chunkBytes === chunkBytes && prior.ref && sameRef({ ...prior.ref, slot: ref.slot }, ref))
            record = { ...record, done: prior.done, hashes: prior.hashes ?? {} };
          await this.#save(record, grant, version);
          state = { ...state, phase: "transferring", totalBytes: ref.bytes };
          this.states.set(state);
          const parts = [];
          for (let index = 0; index < count; index++) {
            await guard.prepare();
            let data = index > 0 && record.done.includes(index) && hashId(record.hashes?.[String(index)]) ? await this.#deps.checkpoints.chunk(record, index) : null;
            if (data && (data.byteLength !== chunkLength(ref.bytes, index, chunkBytes) || await sha256Hex(data) !== record.hashes[String(index)]))
              data = null;
            if (!data) {
              const response = index === 0 ? first : await this.#deps.transport.call("read", { ...scope, refId, index }, guard);
              this.#deps.access.assert(scope, grant, version);
              requireMedia(
                object(response) && response.index === index && hashId(response.sha256),
                "answer",
                "Media read envelope changed between chunks"
              );
              const manifest = readMediaRef(response.manifest);
              requireMedia(
                sameImage(manifest),
                "answer",
                "Media identity or its operation binding changed between chunks"
              );
              ref = manifest;
              record.ref = structuredClone(ref);
              data = decodeChunk(response.data, chunkLength(ref.bytes, index, chunkBytes));
              requireMedia(
                await sha256Hex(data) === response.sha256,
                "hash",
                "Downloaded media chunk hash mismatch"
              );
              await this.#deps.checkpoints.putChunk(record, index, data);
              if (!record.done.includes(index)) record.done.push(index);
              record.hashes[String(index)] = response.sha256;
              await this.#save(record, grant, version);
            }
            this.#deps.access.assert(scope, grant, version);
            parts.push(data);
            state = { ...state, doneBytes: parts.reduce((sum, part) => sum + part.byteLength, 0) };
            this.states.set(state);
          }
          const bytes = new Uint8Array(ref.bytes);
          let offset = 0;
          for (const part of parts) {
            bytes.set(part, offset);
            offset += part.byteLength;
          }
          requireMedia(await sha256Hex(bytes) === ref.sha256, "hash", "Downloaded original SHA-256 mismatch");
          const checked = validateImageHeaders(bytes, `${ref.sha256}.${extensionOf(ref.mime)}`, ref.mime);
          if (!checked.ok) throw new MediaError(checked.code, checked.detail);
          requireMedia(
            checked.metadata.width === ref.width && checked.metadata.height === ref.height && checked.metadata.frames === ref.frames,
            "answer",
            "Downloaded headers disagree with manifest"
          );
          await guard.prepare();
          if (staged) {
            const prepared = this.#prepared(
              scope,
              ref,
              record,
              grant,
              version,
              guard,
              state,
              staged.oid,
              () => acceptsSlot(ref),
              expected?.slot ?? ref.slot
            );
            return { ok: true, ref: structuredClone(ref), prepared };
          }
          const materialized = await this.#deps.files.materialize(
            this.#deps.destination.directory(scope),
            ref,
            bytes,
            () => {
              this.#deps.access.assert(scope, grant, version);
              requireMedia(
                this.#deps.destination.current(scope),
                "source",
                "The target row changed before materialization"
              );
            }
          );
          this.#deps.access.assert(scope, grant, version);
          await this.#deps.checkpoints.drop(record);
          this.#deps.access.assert(scope, grant, version);
          this.states.set({ ...state, file: materialized.path, phase: "ready", doneBytes: ref.bytes, ref });
          return { ok: true, ref, path: materialized.path };
        } catch (error) {
          return this.#failure(state, error);
        } finally {
          leave?.();
        }
      }
      #prepared(scope, ref, record, grant, version, guard, state, oid, slotCurrent, operationSlot) {
        scope = { base: scope.base, row: scope.row };
        ref = structuredClone(ref);
        requireMedia(slotCurrent(), "scope", "The operation comment binding is no longer current");
        const operationRef = { ...ref, slot: operationSlot };
        const directory = relativeMediaPath(this.#deps.destination.directory(scope));
        const planned = relativeMediaPath(`${directory}/${ref.sha256}.${extensionOf(ref.mime)}`);
        let rolledBack = false;
        let publishedValid = true;
        const publishedConflict = () => {
          publishedValid = false;
          const error = new MediaError(
            "conflict",
            "The published image is missing or changed; no file was replaced"
          );
          this.#failure({ ...state, file: planned }, error);
          throw error;
        };
        let committing;
        const current = () => {
          try {
            this.#deps.access.assert(scope, grant, version);
            return !this.#closed && !rolledBack && publishedValid && this.#deps.destination.current(scope) && this.#deps.destination.directory(scope) === directory && slotCurrent();
          } catch {
            return false;
          }
        };
        const fence = (externalCheck) => {
          requireMedia(current(), "stopped", "The staged image lost its operation authorization");
          externalCheck();
          requireMedia(current(), "stopped", "The staged image lost its operation authorization");
        };
        const readVerified = async (externalCheck) => {
          fence(externalCheck);
          let bytes;
          try {
            bytes = await (this.#deps.verificationReader ?? this.#deps.files).read(planned, ref.bytes);
          } catch {
            fence(externalCheck);
            return publishedConflict();
          }
          fence(externalCheck);
          const digest = await sha256Hex(bytes);
          fence(externalCheck);
          if (bytes.byteLength !== ref.bytes || digest !== ref.sha256) return publishedConflict();
          return { path: planned, ref: structuredClone(operationRef), sha256: digest };
        };
        const verify = async (externalCheck) => {
          await guard.prepare();
          fence(externalCheck);
          const prior = committing;
          requireMedia(prior, "cache", "The staged image has not been published");
          await prior;
          fence(externalCheck);
          return readVerified(externalCheck);
        };
        return {
          oid,
          ref: structuredClone(operationRef),
          path: planned,
          current,
          commit: (externalCheck) => {
            const prior = committing;
            if (prior)
              return (async () => {
                await verify(externalCheck);
                return prior;
              })();
            committing = (async () => {
              const check = () => fence(externalCheck);
              const leave = this.#enter(grant, scope, false);
              try {
                await guard.prepare();
                check();
                const saved = await this.#deps.checkpoints.get(record);
                requireMedia(
                  saved?.operationId === oid && saved.ref && sameRef({ ...saved.ref, slot: ref.slot }, ref),
                  "cache",
                  "The operation staging checkpoint is missing or changed"
                );
                const bytes = new Uint8Array(ref.bytes);
                for (let index = 0; index < chunkCount(ref.bytes, record.chunkBytes); index++) {
                  const chunk2 = await this.#deps.checkpoints.chunk(record, index);
                  requireMedia(
                    chunk2 && chunk2.byteLength === chunkLength(ref.bytes, index, record.chunkBytes) && await sha256Hex(chunk2) === saved.hashes?.[String(index)],
                    "hash",
                    "Staged image chunk changed"
                  );
                  bytes.set(chunk2, index * record.chunkBytes);
                }
                requireMedia(await sha256Hex(bytes) === ref.sha256, "hash", "Staged original digest changed");
                const header2 = validateImageHeaders(bytes, `${ref.sha256}.${extensionOf(ref.mime)}`, ref.mime);
                requireMedia(
                  header2.ok && header2.metadata.width === ref.width && header2.metadata.height === ref.height && header2.metadata.frames === ref.frames,
                  "hash",
                  "Staged headers changed"
                );
                await guard.prepare();
                check();
                const file = await this.#deps.files.materialize(directory, ref, bytes, check);
                check();
                if (file.path !== planned) return publishedConflict();
                await this.#deps.checkpoints.drop(record);
                check();
                await readVerified(externalCheck);
                this.states.set({ ...state, file: file.path, phase: "ready", doneBytes: ref.bytes, ref });
                return { ...file, ref: structuredClone(operationRef) };
              } finally {
                leave();
              }
            })().catch((error) => {
              committing = void 0;
              throw error;
            });
            return committing;
          },
          verify,
          verifyExisting: async (externalCheck) => {
            await guard.prepare();
            fence(externalCheck);
            return readVerified(externalCheck);
          },
          rollback: async () => {
            rolledBack = true;
            await this.#deps.checkpoints.drop(record);
          }
        };
      }
      /** Immediate local deny; server purge/ack is the existing configuration sync's responsibility. */
      dispose() {
        this.#closed = true;
      }
      async revoke(base) {
        this.#deps.access.stop(base);
        const states = this.states.list(base), scope = states[0] ?? { base, row: "" };
        this.states.stop(base, this.#deps.access.revocationPending(scope));
        for (const record of await this.#deps.checkpoints.list(base)) await this.#deps.checkpoints.drop(record);
      }
      async reconcile() {
        for (const record of await this.#deps.checkpoints.list()) {
          let keep = false;
          try {
            const now = this.#deps.access.current(record);
            keep = now.pair === record.grant.pair && now.space === record.space && now.epoch === record.epoch && now.consentAt === record.grant.consentAt && now.digest === record.grant.digest;
          } catch {
          }
          if (!keep) {
            this.#deps.access.stop(record.base);
            this.states.stop(record.base, this.#deps.access.revocationPending(record));
            await this.#deps.checkpoints.drop(record);
          }
        }
      }
    };
  }
});

// media/handlers.ts
function createAgentMediaHandlers(deps) {
  const sources = new AgentMediaSources(deps.files);
  const directory = relativeMediaPath(deps.outputDirectory ?? "agent-media");
  const destinations = /* @__PURE__ */ new Map();
  const destinationKey = (scope) => JSON.stringify([scope.base, scope.row]);
  const transfers = new MediaTransfers({
    ...deps,
    sources,
    destination: {
      confirm: async (scope) => {
        requireMedia(
          mediaScopeId(scope.base) && mediaScopeId(scope.row),
          "scope",
          "Invalid image target scope"
        );
        destinations.set(destinationKey(scope), `${directory}/${await sha256Hex(destinationKey(scope))}`);
      },
      current: (scope) => mediaScopeId(scope.base) && mediaScopeId(scope.row) && destinations.has(destinationKey(scope)),
      directory: (scope) => {
        const path3 = destinations.get(destinationKey(scope));
        requireMedia(path3, "scope", "The local image target was not confirmed");
        return path3;
      }
    }
  });
  const fail = (error) => ({
    ok: false,
    code: error instanceof MediaError ? error.code : "io",
    retryable: error instanceof MediaError ? error.retryable : true,
    ...error instanceof MediaError && error.reason ? { reason: error.reason } : {},
    ...error instanceof MediaError && error.limit ? { limit: error.limit } : {}
  });
  return {
    transfers,
    async imagePut(input) {
      let uploaded;
      try {
        requireMedia(
          object(input) && Object.keys(input).every(
            (key) => ["base", "row", "file", "slot", "idem", "attach"].includes(key)
          ) && (!input.attach || object(input.attach) && Object.keys(input.attach).every((key) => ["target", "newComment"].includes(key))),
          "validation",
          "Unknown image-put argument"
        );
        const scope = { base: input.base, row: input.row };
        requireMedia(
          mediaScopeId(scope.base) && mediaScopeId(scope.row),
          "scope",
          "Invalid image upload scope"
        );
        let command;
        if (input.attach) {
          requireMedia(
            input.slot === void 0,
            "validation",
            "An attachment slot is derived from its exact target"
          );
          requireMedia(
            input.idem && IMAGE_COMMAND_IDEM.test(input.idem),
            "scope",
            "An attachment command needs its stable idem"
          );
          const read = readImageLinkInput({
            ...scope,
            ref: "pending-ref",
            target: input.attach.target,
            idem: input.idem,
            ...input.attach.newComment ? { newComment: input.attach.newComment } : {}
          });
          requireMedia(read.ok, "validation", "Invalid typed image attachment intent");
          requireMedia(
            ![...Object.values(read.input.target), ...Object.values(read.input.newComment ?? {})].some(
              (value) => typeof value === "string" && holdsAgentKey(value)
            ),
            "validation",
            "The image intent contains a key and was not stored or sent"
          );
          const { ref: _unused, ...intent } = read.input;
          command = intent;
          requireMedia(
            deps.attachment && deps.handoffs,
            "capability",
            "Durable native attachment ports are unavailable"
          );
        } else
          requireMedia(
            typeof input.slot === "string" && /^(field|comment|comment-op):[A-Za-z0-9_-]{1,200}$/.test(input.slot) && (input.idem === void 0 || IMAGE_COMMAND_IDEM.test(input.idem)),
            "scope",
            "Image upload requires a normative row target"
          );
        const version = deps.access.version(scope.base), grant = await deps.access.acquire(scope);
        let slot = input.slot, identity, oid;
        if (command) {
          identity = await deps.attachment.identity();
          requireMedia(
            identity.signerId === grant.pair && identity.space === grant.space,
            "pair",
            "The attachment principal differs from the verified media context"
          );
          oid = await imageActionOid(identity.space, identity.signerId, command.idem);
          slot = imageSlot(command.target, oid);
        }
        const source = await sources.source(scope, input.file, slot, input.idem);
        let handoff;
        if (command) {
          const bytes = await sources.read(
            source,
            Math.min(grant.limits.imageBytes, IMAGE_HEADER_LIMITS.bytes)
          );
          const parsed = validateImageHeaders(bytes, source.name, source.mime);
          if (!parsed.ok) throw new MediaError(parsed.code, parsed.detail);
          const sha2562 = await sha256Hex(bytes), print = await sha256Hex(JSON.stringify([command, sha2562, source.name, source.mime]));
          deps.access.assert(scope, grant, version);
          const previous = await deps.handoffs.getHandoff(identity, command.idem);
          requireMedia(
            !previous || previous.print === print,
            "conflict",
            "This idem belongs to another image or target intent"
          );
          requireMedia(
            !previous || previous.epoch === grant.epoch && previous.consentAt === grant.consentAt && previous.digest === grant.digest,
            "stopped",
            "The recorded image intent belongs to another permission or service epoch"
          );
          handoff = previous ?? {
            v: 1,
            identity,
            idem: command.idem,
            print,
            epoch: grant.epoch,
            consentAt: grant.consentAt,
            digest: grant.digest,
            command,
            sha256: sha2562,
            name: source.name,
            mime: source.mime,
            file: source.path
          };
          await deps.handoffs.putHandoff(handoff);
          deps.access.assert(scope, grant, version);
        }
        const result2 = await transfers.put(source);
        if (!result2.ok) return { ...result2, ...command ? { idem: command.idem } : {} };
        uploaded = result2;
        if (!command) return result2;
        requireMedia(
          result2.ref.sha256 === handoff.sha256 && result2.uploadId && mediaId(result2.uploadId),
          "answer",
          "The committed image changed before attachment"
        );
        handoff = { ...handoff, ref: result2.ref, uploadId: result2.uploadId };
        await deps.handoffs.putHandoff(handoff);
        const guard = {
          prepare: async () => {
            await deps.access.refresh(scope, grant, version);
            if (!deps.attachment.attachmentCapable(scope))
              throw new MediaError(
                "capability",
                "Both op-v2 and images-v1 are required for attachment",
                true
              );
          },
          canSend: () => {
            try {
              deps.access.assert(scope, grant, version);
              return deps.attachment.attachmentCapable(scope);
            } catch {
              return false;
            }
          }
        };
        await guard.prepare();
        const receipt = await deps.attachment.link({ ...command, ref: result2.ref.id }, guard);
        deps.access.assert(scope, grant, version);
        requireMedia(
          object(receipt) && receipt.queued === true && receipt.oid === oid,
          "answer",
          "No durable native queue receipt was returned"
        );
        await deps.handoffs.putHandoff({ ...handoff, receipt: { oid, queued: true } });
        deps.access.assert(scope, grant, version);
        return { ...result2, idem: command.idem, queued: { oid } };
      } catch (error) {
        return {
          ...fail(error),
          ...input.idem ? { idem: input.idem } : {},
          ...uploaded ? { ref: uploaded.ref, uploadId: uploaded.uploadId } : {}
        };
      }
    },
    imageGet(input) {
      return transfers.get(input, input.refId);
    },
    close() {
      transfers.dispose();
    }
  };
}
var AgentMediaSources;
var init_handlers = __esm({
  "media/handlers.ts"() {
    "use strict";
    init_engine();
    init_filesystem();
    init_protocol();
    init_image_command();
    init_media_wire();
    init_bundle();
    init_sign();
    init_image_headers();
    init_protocol();
    AgentMediaSources = class {
      #files;
      #confirmed = /* @__PURE__ */ new WeakSet();
      constructor(files) {
        this.#files = files;
      }
      async source(scope, inputPath, slot, requestId) {
        const path3 = relativeMediaPath(inputPath), name = path3.split("/").at(-1);
        const mime = mimeOfName(name);
        requireMedia(mime, "unsupported", "Only supported original image files can be relayed");
        const source = {
          base: scope.base,
          row: scope.row,
          path: path3,
          name,
          mime,
          slot,
          revision: await this.#files.revision(path3),
          ...requestId ? { requestId } : {}
        };
        this.#confirmed.add(source);
        return source;
      }
      async confirm(source) {
        requireMedia(
          this.#confirmed.has(source) && await this.#files.revision(source.path) === source.revision,
          "changed",
          "The explicitly selected local image changed"
        );
      }
      current(source) {
        return this.#confirmed.has(source);
      }
      async read(source, maxBytes) {
        await this.confirm(source);
        const bytes = await this.#files.read(source.path, maxBytes);
        await this.confirm(source);
        return bytes;
      }
    };
  }
});

// media/transport.ts
function agentMediaTransport(options) {
  options = {
    ...options,
    env: { ...options.env },
    ...options.backoff ? { backoff: [...options.backoff] } : {}
  };
  return {
    async call(action, input, guard) {
      requireMedia(MEDIA_ACTIONS.includes(action), "path", "Unknown media action");
      let preparationError;
      const result2 = await callSigned({
        ...options,
        endpoint: { kind: "media", name: action },
        input,
        prepare: async () => {
          try {
            await guard.prepare();
          } catch (error) {
            preparationError = error;
            throw error;
          }
        },
        canSend: guard.canSend
      });
      if (preparationError) throw preparationError;
      if (result2.exit !== 0) {
        const error = object(result2.out.error) && typeof result2.out.error.code === "string" ? result2.out.error.code : "answer";
        throw new MediaError(
          error,
          "The signed media request was refused",
          ["unreachable", "unavailable", "rate-limit", "quota"].includes(error),
          {
            reason: typeof result2.out.reason === "string" ? result2.out.reason : void 0,
            limit: typeof result2.out.limit === "number" ? result2.out.limit : void 0
          }
        );
      }
      requireMedia(guard.canSend(), "stopped", "Image access changed before accepting the answer");
      return result2.out;
    }
  };
}
var init_transport2 = __esm({
  "media/transport.ts"() {
    "use strict";
    init_client();
    init_protocol();
  }
});

// media/cli.ts
var cli_exports = {};
__export(cli_exports, {
  runImageCli: () => runImageCli
});
import fs2 from "node:fs/promises";
import path2 from "node:path";
function absolute(value) {
  requireMedia(
    typeof value === "string" && path2.isAbsolute(value) && (path2.sep !== "\\" || /^[A-Za-z]:[\\/]/.test(value)) && !value.startsWith("//") && !value.startsWith("\\\\") && !value.includes("\0"),
    "path",
    "An explicit absolute local path is required"
  );
  const resolved = path2.resolve(value);
  requireMedia(resolved !== path2.parse(resolved).root, "path", "A filesystem root is not an image directory");
  return resolved;
}
async function realParents(value) {
  let current = value;
  for (; ; ) {
    try {
      const stat = await fs2.lstat(current);
      requireMedia(!stat.isSymbolicLink(), "path", "A local image/cache path contains a symlink or junction");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const parent = path2.dirname(current);
    if (parent === current) break;
    current = parent;
  }
}
async function privateCache(value) {
  await realParents(value);
  for (let current = value; ; current = path2.dirname(current)) {
    try {
      await fs2.lstat(path2.join(current, ".obsidian"));
      throw new MediaError("cache", "The cache must be outside Obsidian vaults");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    if (path2.dirname(current) === current) break;
  }
  try {
    const names = await fs2.readdir(value);
    requireMedia(
      names.length === 0 || names.includes(".buba-agent-media.json"),
      "cache",
      "Use a dedicated private media cache directory"
    );
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}
async function runImageCli(options) {
  let runtime, checkpoints, handlers;
  try {
    const { input, op } = options;
    const allowed = op === "image-put" ? [
      "base",
      "row",
      "file",
      "cache",
      "idem",
      "slot",
      "field",
      "comment",
      "version",
      "new-comment",
      "kind",
      "thread"
    ] : ["base", "row", "ref", "out", "cache"];
    requireMedia(
      Object.entries(input).every(
        ([key, value]) => allowed.includes(key) && typeof value === "string" && !holdsAgentKey(value)
      ),
      "validation",
      "Unknown/bare image flag or key material"
    );
    const scope = { base: String(input.base ?? ""), row: String(input.row ?? "") };
    requireMedia(
      mediaScopeId(scope.base) && mediaScopeId(scope.row),
      "scope",
      "Explicit base and row IDs are required"
    );
    const cache = absolute(input.cache), local = absolute(op === "image-put" ? input.file : input.out);
    const root = op === "image-put" ? path2.dirname(local) : local;
    requireMedia(
      !contains(root, cache) && !contains(cache, root),
      "cache",
      "Cache and input/output directories must be separate"
    );
    let put;
    if (op === "image-put") {
      requireMedia(
        typeof input.idem === "string" && IDEM.test(input.idem),
        "validation",
        "image-put requires the same explicit idem on resume"
      );
      const modes = ["slot", "field", "comment", "new-comment"].filter((key) => input[key] !== void 0);
      requireMedia(modes.length === 1, "validation", "Choose one slot, field, comment or new-comment target");
      put = { ...scope, file: path2.basename(local), idem: input.idem };
      if (input.slot !== void 0) {
        requireMedia(
          !input.version && !input.kind && !input.thread,
          "validation",
          "Byte-only upload takes no comment fields"
        );
        put.slot = String(input.slot);
        requireMedia(
          /^(field|comment|comment-op):[A-Za-z0-9_-]{1,200}$/.test(put.slot),
          "validation",
          "Invalid byte-only slot"
        );
      } else {
        const target = input.field !== void 0 ? { kind: "field", field: input.field } : input.comment !== void 0 ? { kind: "comment", first: input.comment, version: input.version } : { kind: "new-comment", step: 0 };
        requireMedia(
          input.field === void 0 || !input.version && !input.kind && !input.thread,
          "validation",
          "A files field takes no comment fields"
        );
        requireMedia(
          input.comment === void 0 || !input.kind && !input.thread,
          "validation",
          "An existing comment takes no new-comment fields"
        );
        requireMedia(
          input["new-comment"] === void 0 || input.version === void 0,
          "validation",
          "A new comment has no existing version"
        );
        const parsed = readImageLinkInput({
          ...scope,
          ref: "pending-ref",
          idem: input.idem,
          target,
          ...input["new-comment"] !== void 0 ? {
            newComment: {
              text: input["new-comment"],
              ...input.kind ? { kind: input.kind } : {},
              ...input.thread ? { thread: input.thread } : {}
            }
          } : {}
        });
        requireMedia(parsed.ok, "validation", "Invalid typed image target");
        put.attach = {
          target: parsed.input.target,
          ...parsed.input.newComment ? { newComment: parsed.input.newComment } : {}
        };
      }
    } else requireMedia(mediaId(input.ref), "validation", "image-get requires an opaque ref ID");
    const bundle = parseBundle(options.env.BUBA_AGENTS);
    if (!bundle.ok) return failed(bundle.error === "missing" ? "no-bundle" : "bad-bundle");
    const role = options.role?.toLowerCase();
    if (!isAgentRole(role) || !bundle.bundle.roles.includes(role)) return failed("no-role");
    if (op === "image-put" && !roleWrites(role)) return failed("forbidden");
    const client = { ...options, role };
    runtime = new AgentMediaRuntime(client, ["images-v1", "op-v2"]);
    const access = runtime.access();
    await runtime.identity();
    await access.acquire(scope);
    await privateCache(cache);
    await realParents(local);
    if (op === "image-get") await fs2.mkdir(root, { recursive: true });
    checkpoints = await SqliteMediaCheckpoints.open(cache);
    handlers = createAgentMediaHandlers({
      access,
      transport: agentMediaTransport(client),
      checkpoints,
      files: new NativeMediaFiles(root, fs2, path2),
      handoffs: checkpoints,
      attachment: runtime
    });
    const result2 = op === "image-put" ? await handlers.imagePut(put) : await handlers.imageGet({ ...scope, refId: String(input.ref) });
    if (!result2.ok) {
      const { ok: _ok, code, ...more } = result2;
      return failed(code, { ...more, ..."ref" in result2 && result2.ref ? { stage: "uploaded" } : {} });
    }
    return {
      exit: 0,
      out: {
        ...result2,
        stage: op === "image-get" ? "saved" : "queued" in result2 && result2.queued ? "queued" : "uploaded",
        ...result2.path ? { path: path2.join(root, result2.path) } : {}
      }
    };
  } catch (error) {
    return failed(error instanceof MediaError ? error.code : "io");
  } finally {
    handlers?.close();
    runtime?.stop();
    await checkpoints?.close();
  }
}
var failed, contains;
var init_cli = __esm({
  "media/cli.ts"() {
    "use strict";
    init_args();
    init_bundle();
    init_image_command();
    init_filesystem();
    init_protocol();
    init_runtime();
    init_checkpoints();
    init_handlers();
    init_transport2();
    failed = (code, more = {}) => ({
      exit: 1,
      out: { ok: false, error: { code, message: "Image command was not completed" }, ...more }
    });
    contains = (parent, child) => {
      const relative = path2.relative(parent, child);
      return !relative || !path2.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path2.sep);
    };
  }
});

// client.ts
function refusal(code, message, more = {}) {
  return { exit: 1, out: { ok: false, error: { code, message }, ...more } };
}
function help(env) {
  const read = parseBundle(env[BUNDLE_VARIABLE]);
  return {
    exit: 0,
    out: {
      ok: true,
      usage: "node buba-agent.mjs <operation> key=value… as=<role>",
      operations: [...OP_NAMES, ...MEDIA_COMMANDS],
      images: {
        put: "image-put base=<id> row=<id> file=<absolute file> cache=<private absolute directory> idem=<key> field=<files field id> as=<role>",
        byteOnly: "Use slot=field:<id> instead of field= to upload a ref without an attachment action.",
        get: "image-get base=<id> row=<id> ref=<media id> out=<absolute directory> cache=<private absolute directory> as=<role>",
        comment: "Use comment=<first> version=<current id> or new-comment=<text> [kind=<kind> thread=<first>] instead of field=.",
        result: "uploaded is a committed ref; queued is one pending native operation, never applied. image-get only saves verified bytes. Repeat image-put with the same idem/cache/source/target to resume.",
        cache: "cache must be private local storage outside vault/Sync and input/output directories."
      },
      reading: [...READ_OPS, "image-get"],
      writing: [...WRITE_OP_NAMES, "image-put"],
      service: read.ok ? read.bundle.address.url : null,
      roles: read.ok ? [...read.bundle.roles] : []
    }
  };
}
function jsonObject(body) {
  try {
    const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
function errorCode(answer) {
  const error = answer.error;
  if (error && typeof error === "object" && typeof error.code === "string")
    return error.code;
  return null;
}
async function runClient(options) {
  try {
    return await run(options);
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    return refusal("bad-answer", `the client failed (${name})`);
  }
}
async function run(options) {
  const parsed = parseArgs(options.argv);
  if (parsed.kind === "help") return help(options.env);
  if (parsed.kind === "refusal") return refusal("validation", parsed.message);
  if (parsed.kind === "media") {
    const { runImageCli: runImageCli2 } = await Promise.resolve().then(() => (init_cli(), cli_exports));
    return runImageCli2({ ...options, ...parsed });
  }
  return signedCall({
    ...options,
    endpoint: { kind: "operation", name: parsed.op },
    role: parsed.role,
    input: parsed.input
  });
}
async function callSigned(options) {
  try {
    return await signedCall(options);
  } catch (error) {
    const name = error instanceof Error ? error.name : "Error";
    return refusal("bad-answer", `the client failed (${name})`);
  }
}
async function signedCall(options) {
  const { endpoint } = options;
  let input = options.input;
  const operation = endpoint?.kind === "operation" && isOpName(endpoint.name) ? endpoint.name : null;
  const media = endpoint?.kind === "media" && ["begin", "chunk", "commit", "read", "abort"].includes(endpoint.name) ? endpoint.name : null;
  const attachment = endpoint?.kind === "attachment" && endpoint.name === "image-link";
  if (!operation && !media && !attachment)
    return refusal("validation", "the signed endpoint is not supported");
  if (attachment) {
    const read2 = readImageLinkInput(input);
    if (!read2.ok) return refusal("validation", `invalid image-link ${read2.why}`);
    if ([...Object.values(read2.input.target), ...Object.values(read2.input.newComment ?? {})].some(
      (value) => typeof value === "string" && holdsAgentKey(value)
    ))
      return refusal("validation", "the attachment intent holds an agents key and is not sent");
    input = { ...read2.input };
  }
  const op = operation ?? (media ? `media-${media}` : "image-link");
  const writes = operation ? isWriteOpName(operation) : attachment || media !== "read";
  if (input.idem !== void 0 && (!writes || typeof input.idem !== "string" || !IDEM.test(input.idem)))
    return refusal("validation", "idem is accepted only on writes as 8 to 64 letters, digits, _ and -");
  for (const [flag, value] of Object.entries(input))
    if (typeof value === "string" && holdsAgentKey(value))
      return refusal(
        "validation",
        `${flag}= holds a key of the agents' bundle; it is not sent. Take the key out of the text`
      );
  if (options.role !== null && holdsAgentKey(options.role))
    return refusal("no-role", "as= names a role (builder, reviewer…), never the bundle itself");
  const read = parseBundle(options.env[BUNDLE_VARIABLE]);
  if (!read.ok)
    return read.error === "missing" ? refusal(
      "no-bundle",
      `${BUNDLE_VARIABLE} is not set: the owner puts the bundle line from the service's setup page into the environment`
    ) : refusal("bad-bundle", `${BUNDLE_VARIABLE} is not read: ${BUNDLE_WHY[read.error] ?? read.error}`);
  const { bundle } = read;
  const asked = options.role?.toLowerCase() ?? "";
  if (!asked) return refusal("no-role", `as=<role> is needed; the bundle holds ${bundle.roles.join(", ")}`);
  if (!isAgentRole(asked) || !bundle.roles.includes(asked))
    return refusal(
      "no-role",
      // A role is a short word; anything else given to `as=` is not repeated.
      `the bundle has no key of the role ${/^[a-z]{1,20}$/.test(asked) ? asked : "given"}; it holds ${bundle.roles.join(", ")}`
    );
  const role = asked;
  if (writes && !roleWrites(role)) return refusal("forbidden", `the role ${role} only reads; ${op} writes`);
  const signer = await roleSigner(bundle, role);
  if (!signer) return refusal("bad-bundle", `the key of the role ${role} does not import`);
  const idem = writes ? typeof input.idem === "string" ? input.idem : `c${toB64u(randomBytes(16))}` : null;
  const sentInput = idem ? { ...input, idem } : input;
  const body = utf8(JSON.stringify(sentInput));
  if (body.length > WIRE_MAX)
    return refusal("validation", `the input is ${body.length} bytes, at most ${WIRE_MAX}: write it in parts`);
  const url = `${bundle.address.url}/v1/${operation ? `call/${operation}` : attachment ? "call/image-link" : `media/${media}`}`;
  const target = new URL(url);
  const path3 = target.pathname;
  const way = transport({ fetch: options.fetch, env: options.env, target });
  const now = options.now ?? Date.now;
  const backoff = options.backoff ?? BACKOFF;
  const sleep = options.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
  const unknown = idem ? { idem } : {};
  let correction = 0;
  let clockFixed = false;
  let switched = false;
  let last = {
    code: "unreachable",
    message: "no answer"
  };
  for (let attempt = 0; attempt <= backoff.length; attempt++) {
    if (attempt > 0) await sleep(Math.max(backoff[attempt - 1], waitOf(last.retryAfter)));
    const nonce = newNonce();
    const head = { id: signer.id, method: "POST", path: path3, time: now() + correction, nonce };
    const headers = await signRequest(signer.key, { ...head, body });
    const digest = await requestDigest({ ...head, body });
    await options.prepare?.();
    if (options.canSend?.() === false)
      return refusal("forbidden", "access changed before the request was sent", unknown);
    let answer;
    try {
      answer = await way.send({
        url,
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body,
        timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
        ...media || attachment ? { maxAnswerBytes: WIRE_MAX } : {}
      });
    } catch (error) {
      if (!(error instanceof TransportError)) throw error;
      last = { code: "unreachable", message: `the service did not answer: ${error.message}` };
      if (error.switched && !switched) {
        switched = true;
        attempt--;
      }
      continue;
    }
    if (options.canSend?.() === false)
      return refusal("forbidden", "access changed while awaiting the answer", unknown);
    const key = await answerKey(answer.headers, bundle.fingerprint);
    if (key === "wrong")
      return refusal(
        "bad-answer",
        "the answer came with a key that is not the service's of the bundle; nothing is taken from it",
        unknown
      );
    const bound = key === "missing" ? false : await answerBinding(key.key, {
      status: answer.status,
      nonce,
      request: digest,
      head: await requestHeadDigest(head),
      body: answer.body,
      headers: answer.headers
    });
    if (!bound) {
      last = {
        code: "bad-answer",
        message: answer.status >= 400 ? `an unverified refusal (${answer.status}): the answer is not signed by the service for this request` : `the answer (${answer.status}) is not signed by the service for this request`
      };
      continue;
    }
    const out = jsonObject(answer.body);
    if (options.canSend?.() === false)
      return refusal("forbidden", "access changed before the answer was accepted", unknown);
    if (!out || typeof out.ok !== "boolean" || out.ok && (answer.status < 200 || answer.status >= 300))
      return refusal("bad-answer", `the service answered ${answer.status} without a JSON answer`, unknown);
    const at = clockRefusal(out);
    if (at !== null && !clockFixed) {
      correction = at - now();
      clockFixed = true;
      attempt--;
      continue;
    }
    const code = out.ok ? null : errorCode(out);
    if (out.ok === false && code === null)
      return refusal("bad-answer", `the service answered ${answer.status} without a refusal code`, unknown);
    const why = typeof out.why === "string" ? out.why : null;
    const retryAfter = typeof out.retryAfter === "number" ? out.retryAfter : void 0;
    if (writes && code !== null && (bound === "head" || copyCanGet(code, why))) {
      last = {
        code: "bad-answer",
        message: `the service refused a send as ${code}${why ? `/${why}` : ""}, which does not tell whether the call was written`,
        ...retryAfter !== void 0 ? { retryAfter } : {}
      };
      continue;
    }
    if (code === "unavailable" || code === "rate-limit" || answer.status >= 500) {
      if (attempt === backoff.length) return { exit: 1, out: { ...out, ...unknown } };
      last = { code: "unreachable", message: "the service cannot answer now", retryAfter };
      continue;
    }
    return { exit: out.ok ? 0 : 1, out };
  }
  return refusal(last.code, `${last.message}; tried ${backoff.length + 1} times`, {
    ...unknown,
    ...last.retryAfter !== void 0 ? { retryAfter: last.retryAfter } : {}
  });
}
function copyCanGet(code, why) {
  if (code === "unauthenticated")
    return why === "replay" || why === "signature" || why === "key" || why === "headers";
  return code === "rate-limit" && why === "blocked";
}
function waitOf(retryAfter) {
  return retryAfter && Number.isSafeInteger(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 60) * 1e3 : 0;
}
var SERVICE_KEY_HEADER, BUNDLE_VARIABLE, BACKOFF, TIMEOUT_MS, BUNDLE_WHY;
var init_client = __esm({
  "client.ts"() {
    "use strict";
    init_bundle();
    init_sign();
    init_types2();
    init_wire_limits();
    init_args();
    init_image_command();
    init_transport();
    SERVICE_KEY_HEADER = HEADER.key;
    BUNDLE_VARIABLE = "BUBA_AGENTS";
    BACKOFF = [500, 2e3, 5e3];
    TIMEOUT_MS = 3e4;
    BUNDLE_WHY = {
      "not-bundle": "it is not the line of a bundle (buba-agents-v1.…)",
      address: "its service address is not https://<host>/<space>",
      fingerprint: "it has no fingerprint of the service key",
      keys: "a role key in it is of the wrong shape"
    };
  }
});

// main.ts
init_client();
var result = await runClient({ argv: process.argv.slice(2), env: process.env });
process.stdout.write(`${JSON.stringify(result.out)}
`);
process.exitCode = result.exit;
