---
title: Compatibility
nav_order: 5
---

# Compatibility

fig implements selected Node.js and Web APIs. API presence does not imply full
Node.js, Bun, npm, or WHATWG compatibility. Check the behavior your application
uses, particularly stream adapters, native add-ons, and package installation.

## Modules

CommonJS supports relative and package resolution, `require`, caching, package
`main`, and supported `exports` and `imports` mappings. ES modules use the
JavaScriptCore module loader with Wave resolution and CommonJS, built-in, and
JSON interop. Relative dynamic imports from CommonJS support paths containing
spaces, percent signs, hashes, and Unicode.

`require(ESM)` and inference of named exports from CommonJS are not supported.
The public `URL` API supports HTTP(S); `url.fileURLToPath` and `pathToFileURL`
are not available.

## Core APIs

| Area | Available subset |
| --- | --- |
| Globals | `console`, `Buffer`, `global`, `performance.now` and `timeOrigin`, `atob`, `btoa` |
| Utilities | `util.inspect`, `format`, `inherits`, `promisify`, `callbackify`, `deprecate`, `isDeepStrictEqual` |
| Assertions | Strict equality and deep strict comparison, with negated forms |
| Modules | Selected `events`, `path`, `os`, `url`, and `querystring` APIs |
| Files | Synchronous, Promise, and callback operations; partial FileHandle and file streams |
| Cryptography | Hashes, HMAC, and operating-system random bytes |
| Networking | HTTP server/client APIs, HTTPS client, and `fetch` |

### Utilities and assertions

`util.inspect` accepts `depth`, `breakLength`, `maxArrayLength`, and
`maxStringLength`. Other options, including colors, sorting, and hidden fields,
are ignored. Proxy targets, Promise state, and WeakMap/WeakSet contents are not
exposed; proxies print as `Proxy(<target unavailable>)`.

`util.deprecate` warns once per wrapper to stderr. It does not provide
`process.emitWarning`, warning events, code-level deduplication, or
`--no-deprecation`; constructor wrapping with `new` is not specially handled.
`util.promisify.custom` uses `Symbol.for('nodejs.util.promisify.custom')`.

`assert.deepStrictEqual` and `util.isDeepStrictEqual` compare prototypes, enumerable
own string and Symbol keys, and supported built-in structures. Cycles are
supported. Comparison is bounded to depth 64 and two million steps.
WeakMap and Promise contents are not inspected. `assert.equal` and `deepEqual`
use strict semantics; they are not Node.js's loose comparison variants.

`querystring.parse`/`decode` and `stringify`/`encode` support the default separators.
Custom separators and options are not supported. Parsing is limited to 8,191
input bytes and 1,024 pairs; serialization follows the URL pair budget.

### JSON

`JSON.parse` and `JSON.stringify` use wjson, including reviver, replacer, and
`toJSON` handling. A reviver receives a fresh context object with `source` for
unchanged primitive values; objects and values changed by callbacks have no
source field. Host limits apply to input size, depth, and collection size.

## Timers and process

Timeout objects support `ref`, `unref`, `hasRef`, `refresh`, `close`, and numeric
conversion. Unreferenced timers do not keep the event loop alive. `setImmediate`
uses the timer store and does not guarantee Node.js's check-phase ordering.

`timers/promises` provides `setTimeout`, `setImmediate`, `scheduler.wait`, and
`scheduler.yield`. Options such as `signal` and `ref` are rejected; the
`setInterval` async iterator is not implemented.

`process.nextTick` runs before Promise jobs on ordinary host entry returns.
Ticks scheduled by a Promise job run after the current engine checkpoint.

`process` includes identification fields, environment and arguments, `cwd`,
`chdir`, exit handling, `hrtime`, `uptime`, `memoryUsage`, and selected process
events. `process.version` and `versions.fig` identify Fig. The legacy
`versions.jsrt` key has the same value. `versions.node` is
absent. `memoryUsage` reports RSS, with JavaScript heap and external-memory fields
set to zero. Exit codes are integers from 0 through 255.

`SIGINT`, `SIGTERM`, `beforeExit`, and `exit` have partial support. Signal
subscriptions alone do not keep the process alive. Worker signal subscriptions,
`process.chdir`, and `process.exit` are rejected. The working directory is shared
by the process: changing it can affect already queued relative file operations.

stdout and stderr are synchronous Writable streams. stdin is a host Readable
using Linux procfs, with UTF-8 decoding. TTY/raw mode, Worker stdin, IPC, and
`process.kill` are not implemented.

`child_process.spawn` requires an absolute executable path and explicit
`stdio: 'inherit'` or `'pipe'`. Shell execution, PATH lookup, stdio arrays,
custom environment or working directory, and IPC are not supported.

## Files and Node.js streams

Callback forms exist for `readFile`, `writeFile`, `stat`, `lstat`, `access`,
`mkdir`, `unlink`, `rmdir`, `rename`, and `readdir`. Completion uses `nextTick`.
Callback `open`, `close`, `read`, `write`, and `appendFile`, file watching,
permission-changing operations, and further FileHandle overloads are missing.

Readable, Writable, Duplex, Transform, and PassThrough support bounded byte or
object queues, cancellation signals, corking, `_writev`, and partial lifecycle
options. `setEncoding` supports only UTF-8 in byte mode; string queue lengths and
`read(n)` use UTF-16 code units.

Node.js `Readable.from`, async iteration, iterable pipelines, and Writable Web
adapters are not implemented. `Readable.toWeb` and `Readable.fromWeb` are explicit
adapters. `fromWeb` supports encoding, high-water mark, object mode, and signal
options. Avoid consuming a stream through both APIs at once.

## Web APIs

`TextEncoder` supports UTF-8 `encode` and `encodeInto`. `TextDecoder` supports
UTF-8, incremental input, byte views, BOM handling, `fatal`, and `ignoreBOM`.
Other encodings and TextEncoderStream/TextDecoderStream are not implemented.

Event, EventTarget, DOMException, AbortController, and AbortSignal provide a
subset of Web event and cancellation behavior. There is no DOM tree or complete
DOM event dispatch implementation. EventTarget listener errors are reported
through the engine's microtask error path. AbortSignal retains synchronous first
exception propagation; private cancellation runs before user abort listeners.

ReadableStream, WritableStream, and TransformStream provide default
readers/writers/controllers, backpressure, cancellation, piping, teeing, and async
iteration. They are also exposed through `node:stream/web`. Byte/BYOB mode,
stream transfer, and additional queuing-strategy classes are not implemented.
A tee branch that exceeds its queue limit errors both branches and cancels the
source.

### Fetch and bodies

| API | Supported behavior and restrictions |
| --- | --- |
| `Blob` | Copies string, Blob, ArrayBuffer, and view inputs; supports `size`, `type`, `text`, `arrayBuffer`, `bytes`, and `slice`; no `stream` method |
| `Request` | HTTP(S) URL or Request input, method, headers, signal, and buffered body; rejects GET/HEAD bodies and unsupported methods; no streaming constructor body |
| `Response` | Buffered construction, `text`, `json`, `arrayBuffer`, and clone before consumption; status 200–599; rejects bodies for 204/205/304 and custom `statusText` |
| `FormData` | Field access, mutation, and live iteration; Blob values remain Blobs; no HTML form constructor, File class, or multipart parsing |
| `Headers` | Iterable pairs, live sorted iteration, and `getSetCookie`; network response headers are immutable |
| `fetch` | Request inputs and string, byte, Blob, FormData, or Web ReadableStream uploads; partial Fetch options |

A non-null `Response.body` is a Node-style host Readable. Convert explicitly with
`Readable.toWeb` for Web consumption. Network Response cloning is not supported.
Buffered bodies have a 4 MiB budget; FormData allows up to 1,024 fields.

## HTTP and networking

HTTP response headers support lookup, removal, string arrays, and raw-array
`writeHead` input. Header arrays are copied, unlike Node.js's reference behavior.
Numeric header values, custom reason phrases, and user-managed framing headers
are not supported. `STATUS_CODES` contains a small subset of common codes.

Client headers preserve repeated Set-Cookie rows, combine ordinary duplicates,
and apply singleton rules. Fetch exposes separate cookies through
`Headers.getSetCookie()`. Response headers share a 16 KiB and 64-row budget.

HTTP(S) clients use system libcurl. TLS peer and hostname verification are always
required. HTTPS-to-HTTP redirects, URL credentials, and automatic environment
proxies are rejected. The HTTP listener supports explicit WebSocket upgrades.
Server TLS, standalone `net`/`tls`/`dns`, and general proxy support are pending.

### WebSocket client

`new WebSocket(url, protocols)` opens an absolute `ws://` or `wss://` URL.
`http://` and `https://` inputs are normalized to their WebSocket equivalents.
The client exposes the WebSocket state constants, `send`, `close`,
`bufferedAmount`, `protocol`, `extensions`, `binaryType`, and `open`, `message`,
`error`, and `close` events through `EventTarget` and the `on*` properties.
Send accepts strings, Blob, ArrayBuffer, and ArrayBuffer views. Binary messages
arrive as Blob by default, or as ArrayBuffer with `binaryType = "arraybuffer"`.

The linked libcurl must enable the requested WebSocket scheme. `fig --info`
reports `client.ws`, `client.wss`, and the host limits. `wss://` verifies the
certificate and hostname. `SSL_CERT_FILE` can select a custom CA bundle at
process launch. Redirects, credentials in the URL, proxy discovery, negotiated
extensions such as compression are unsupported.
Fig validates the server's accept token against the single handshake key
generated and sent by libcurl.
Each context permits 16 connections. Incoming messages and the outgoing queue
are limited to 4 MiB each, with at most 256 queued sends and 32 offered
subprotocols. The send limit counts pending application payload as reported by
`bufferedAmount`. Fig releases completed 16 KiB segments as the socket writes
them and can retain the sent prefix of one segment plus queue metadata.
An exhausted send queue fails the connection. During closing, pending writes
have a 5-second no-progress deadline starting from the first write attempt.
The 5-second peer response deadline starts after the Close frame is written.
With libcurl 8.14 or newer, Fig schedules Pong between outgoing frames while
continuing to read. With libcurl 8.13, an in-progress frame can defer reads
because libcurl sends automatic Pong through the same frame encoder. A
5-second no-progress write deadline bounds that wait.
The upstream libcurl 8.13 and 8.14 frame decoder can reject a fragmented
message when a control frame arrives between fragments. That decoder behavior
was corrected in upstream 8.15.

### WebSocket server

Register routes on an HTTP/1.1 server. Existing HTTP handlers can use the same
port.

```js
const http = require('node:http');
const server = http.createServer((request, response) => response.end('OK'));

server.websocket('/ws', socket => {
    socket.onmessage = ({data}) => socket.send(data);
});

server.listen(8080, '127.0.0.1');
```

`server.websocket(path, handler, options?)` returns the server. It matches the
request path exactly, keeping the query string in the request metadata. The
handler receives `(socket, request)` after the 101 response write completes.
The socket is already open and supports `send`, `close`, `binaryType`,
`bufferedAmount`, and `message`, `error`, and `close` events. The request
metadata includes `method`, `url`, `httpVersion`, `headers`, and `protocol`.

- `origins` matches the exact serialized Origin (for example,
  `https://example.com`). Entries are scheme and authority without a path,
  query, or fragment. The literal `null` matches an opaque Origin.
  Omit it to accept any Origin, including requests
  without Origin. Set an allowlist for browser endpoints that use cookie-based
  authentication. An empty allowlist rejects every upgrade on that route.
- `authorize(request)` must return boolean `true` synchronously. Other results
  return HTTP 403 before the upgrade.
- `protocols` takes a string or an iterable of strings, in server preference
  order. Fig selects the first protocol also offered by the client. The
  connection can open without a subprotocol when there is no overlap.

Register `server.on('error', (error, details) => ...)` to isolate synchronous
authorization, connection handler, and message listener exceptions, as well as
rejections from Promises returned by those callbacks.
`details.phase` names the callback and `details.request` and `details.socket`
carry the available objects. Authorization exceptions return HTTP 500 when
the connection remains open after the error listener returns.
A Promise returned by `authorize` still returns HTTP 403 and any rejection
reaches the error listener without invoking the Promise's JavaScript
`then` or `Symbol.species`. A failing connection or message callback starts a
Close 1011 handshake while its socket is open. If that socket is already closing
or closed, Fig reports the failure with the original socket and preserves its
close state. When a callback returns a Promise and there is no server error
listener, Fig applies its usual unhandled rejection policy. Exceptions from
WebSocket `error` and `close` event callbacks follow the normal EventTarget
policy.

The server accepts `ws://` over HTTP/1.1. Terminate TLS in front of Fig for
public `wss://` endpoints. Compression and the raw Node `upgrade` event are
pending. Fig uses pinned wslay for frames and reports the codec and limits in
`fig --info`.

Each context permits 16 upgraded server connections within its 64 HTTP
connections and 16 routes per listener. A message and the send queue each have
a 4 MiB limit. The send budget counts pending payload bytes, including an
outstanding write, and releases completed portions of a partially sent frame.
Allocated storage can retain the sent prefix of one segment of up to 16 KiB,
plus queue metadata. The budget and 256-entry limit include queued control
frames. `bufferedAmount` measures application data. An exhausted queue closes
the connection. Each pending write has a 5-second I/O deadline. Fig
allows up to 5 seconds for the peer's Close reply after its own Close write
completes. At expiry it can consume a bounded number of already ready reads or
buffered frames to find the reply. If the peer sends Close first, an in-progress frame can finish under
the write deadline before Fig replies. `server.close()` stops accepting
connections and starts a Close 1001 handshake with its upgraded sockets.
`server.closeAllConnections()` immediately starts transport shutdown for all
owned sockets and updates upgraded sockets to `CLOSING` before returning.

## Workers and native add-ons

Promise checks in `util.types` and structured cloning use a pure engine brand
probe. They do not invoke constructor/species getters or mark rejected Promises
as handled. Promise objects remain non-cloneable even when their prototypes or
constructors have been changed.

Workers use separate owning threads and contexts with bounded message cloning.
MessageChannel, transferable objects, and additional structured-clone types
are not supported.

Native add-ons expose a synchronous Node-API v1 subset. This is not full v1
conformance or the Node.js SDK. See the
[Node-API reference](https://github.com/potatosl/jsrt/blob/main/native/NODE_API.md)
for available calls and unsupported functionality.

## Other missing APIs and tools

Missing modules include `zlib`, `readline`, `tty`, `vm`, `async_hooks`,
`perf_hooks`, and `module`. `crypto.subtle`, watch mode, source maps,
a debugger, profiling tools, and type declarations are not provided.

For installer-specific restrictions, see [Packages](packages.md).

## Boundary behavior

`events.on` subscribes to private AbortSignal state, so cancellation runs before
user abort listeners and is unaffected by replacing public signal methods.
Failed iterator construction rolls back its listener registrations. Cleanup
continues after a removal callback throws, preserving the first exception;
unsuccessful removals can be retried with `return()`.

`util.parseArgs` retains the first exception from an argument getter and stops
reading arguments after failure. Grouped short options are processed through the
whole bounded argument (up to 8,191 UTF-8 bytes), including options beyond the
64th member. Input is never accepted by silently discarding its suffix.
Short option names use a single UTF-8 byte; multibyte short names are rejected
explicitly instead of repeatedly expanding malformed byte fragments.

`StringDecoder` retains only valid incomplete UTF-8 prefixes. Malformed prefixes
are decoded without collapsing multiple invalid sequences into one replacement
character; buffered and streaming UTF-8 decoding use the same error handling.
