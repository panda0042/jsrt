// Real loopback WebSocket and TLS tests. The Wave harness owns the Go peer.
const assert = require('node:assert/strict');
const port = process.argv[2];
const tlsPort = process.argv[3];
const base = 'ws://127.0.0.1:' + port;
const secure = 'wss://localhost:' + tlsPort;
const sockets = new Set();

function payloadByte(index, seed) {
    return (index * 17 + (index >>> 12) * 7 + seed) & 255;
}

function payload(size, seed) {
    const bytes = new Uint8Array(size);
    for (let i = 0; i < bytes.length; i++) {
        bytes[i] = payloadByte(i, seed);
    }
    return bytes;
}

function finishSynchronousWork() {
    const start = performance.now();
    while (performance.now() - start < 5200) {}
}

function openSocket(url, protocols) {
    const socket = new WebSocket(url, protocols);
    sockets.add(socket);
    socket.addEventListener('close', () => sockets.delete(socket), {once: true});
    return socket;
}

function conversation(url, protocols, setup = () => {}) {
    return new Promise((resolve, reject) => {
        const socket = openSocket(url, protocols);
        const events = [];
        const timeout = setTimeout(() => {
            socket.close();
            reject(Error('WebSocket timed out: ' + url + ' ' + events.join(',')));
        }, 6500);
        socket.addEventListener('open', () => events.push('open'));
        socket.addEventListener('error', () => events.push('error'));
        socket.addEventListener('close', e => {
            events.push('close');
            clearTimeout(timeout);
            resolve({socket, events, close: e});
        });
        setup(socket, events);
    });
}

async function rejection(url, protocols, expected = ['error', 'close']) {
    const result = await conversation(url, protocols);
    assert.deepStrictEqual(result.events, expected);
    assert.strictEqual(result.close.code, 1006);
    assert.strictEqual(result.close.reason, '');
    assert.strictEqual(result.close.wasClean, false);
    assert.strictEqual(result.socket.readyState, WebSocket.CLOSED);
}

async function main() {
    for (const EventType of [CloseEvent, MessageEvent]) {
        assert.throws(() => new EventType('test', 42), TypeError);
        assert.strictEqual(new EventType('test', null).type, 'test');
    }
    assert.strictEqual(new CloseEvent('close', {reason: '\uD800'}).reason, '�');
    assert.strictEqual(new MessageEvent('message', {origin: '\uD800', lastEventId: '\uD800'}).origin, '�');
    assert.strictEqual(new MessageEvent('message', {lastEventId: '\uD800'}).lastEventId, '\uD800');

    const events = [];
    const incoming = [];
    const result = await conversation(base + '/ws/fragmented', new Set(['chat.v1', 'chat.v2']), socket => {
        socket.addEventListener('open', () => events.push('first'));
        socket.onopen = () => events.push('obsolete');
        socket.addEventListener('open', () => events.push('last'));
        socket.onopen = function (e) {
            events.push(this === socket && e.target === socket ? 'handler' : 'wrong');
            assert.strictEqual(socket.protocol, 'chat.v2');
            assert.strictEqual(socket.extensions, '');
            assert.strictEqual(socket.readyState, WebSocket.OPEN);
            assert.strictEqual(e.isTrusted, true);
            socket.send('');
            socket.send('a\0\uD800');
            const raw = Uint8Array.from([9, 7, 8, 9]);
            socket.send(new DataView(raw.buffer, 1, 2));
            raw.fill(0);
            socket.send(new Blob([Uint8Array.from([20, 21])]));
            assert.strictEqual(socket.bufferedAmount, 9);
        };
        socket.onmessage = e => {
            assert(e instanceof MessageEvent && e instanceof Event);
            assert.strictEqual(e.origin, base);
            assert.strictEqual(e.source, null);
            if (e.data instanceof Blob) {
                assert.strictEqual(e.data.size, 3);
                incoming.push('blob');
                const conversionError = Error('binaryType conversion');
                assert.throws(() => {
                    socket.binaryType = {toString() { throw conversionError; }};
                }, error => error === conversionError);
                socket.binaryType = 'invalid';
                assert.strictEqual(socket.binaryType, 'blob');
                socket.binaryType = 'arraybuffer';
            } else if (e.data instanceof ArrayBuffer) {
                incoming.push([...new Uint8Array(e.data)].join(','));
            } else {
                incoming.push(e.data);
            }
            if (incoming.length === 7) {
                assert.strictEqual(socket.bufferedAmount, 0);
                socket.close(3000, 'done 🌊');
                assert.strictEqual(socket.readyState, WebSocket.CLOSING);
                socket.send('ignored');
                assert.strictEqual(socket.bufferedAmount, 7);
            }
        };
    });
    assert.deepStrictEqual(result.events, ['open', 'close'], 'fragmented ws connection');
    assert.deepStrictEqual(events, ['first', 'handler', 'last']);
    assert.deepStrictEqual(incoming, ['€', 'blob', '4,5,6', '', 'a\0�', '7,8', '20,21']);
    assert(result.close instanceof CloseEvent && result.close instanceof Event);
    assert.strictEqual(result.close.code, 3000);
    assert.strictEqual(result.close.reason, 'done 🌊');
    assert.strictEqual(result.close.wasClean, true);
    assert.strictEqual(result.socket.bufferedAmount, 7);
    result.socket.send('closed');
    assert.strictEqual(result.socket.bufferedAmount, 13);

    const peer = await conversation(base + '/ws/peer-close');
    assert.deepStrictEqual(peer.events, ['open', 'close'], 'peer-initiated ws close');
    assert.strictEqual(peer.close.code, 1001);
    assert.strictEqual(peer.close.reason, 'bye');
    assert.strictEqual(peer.close.wasClean, true);
    const tls = await conversation(secure + '/ws/echo', undefined, socket => {
        socket.onopen = () => socket.send('secure');
        socket.onmessage = e => {
            assert.strictEqual(e.data, 'secure');
            socket.close();
        };
    });
    assert.deepStrictEqual(tls.events, ['open', 'close'], 'trusted wss connection');
    assert.strictEqual(tls.close.code, 1005);
    assert.strictEqual(tls.close.wasClean, true);
    await rejection('wss://127.0.0.1:' + tlsPort + '/ws/echo');

    for (const path of ['bad-accept', 'duplicate-accept', 'bad-extension', 'bad-protocol', 'rejected', 'early-hints']) {
        await rejection(base + '/ws/' + path);
    }
    await rejection(base + '/ws/echo', 'required');
    await rejection(base + '/ws/bad-utf8', undefined, ['open', 'error', 'close']);
    await rejection(base + '/ws/oversized', undefined, ['open', 'error', 'close']);
    await rejection(base + '/ws/disconnect', undefined, ['open', 'error', 'close']);
    const cancelled = await conversation(base + '/ws/echo', undefined, socket => {
        assert.strictEqual(socket.readyState, WebSocket.CONNECTING);
        assert.throws(() => socket.send('pending'), e => e.name === 'InvalidStateError');
        assert.throws(() => socket.close(1001), e => e.name === 'InvalidAccessError');
        assert.throws(() => socket.close(66536), e => e.name === 'InvalidAccessError');
        assert.throws(() => socket.close(1001.5), e => e.name === 'InvalidAccessError');
        assert.throws(() => socket.close(1000, '가'.repeat(42)), e => e.name === 'SyntaxError');
        socket.close();
    });
    assert.deepStrictEqual(cancelled.events, ['error', 'close']);

    const large = await conversation(base + '/ws/slow-read', undefined, socket => {
        socket.binaryType = 'arraybuffer';
        socket.onopen = () => {
            const bytes = new Uint8Array(4 * 1024 * 1024);
            bytes.fill(91);
            bytes[bytes.length - 1] = 19;
            socket.send(bytes);
            assert.strictEqual(socket.bufferedAmount, bytes.length);
        };
        socket.onmessage = e => {
            const bytes = new Uint8Array(e.data);
            assert.strictEqual(bytes.length, 4 * 1024 * 1024);
            assert.strictEqual(bytes[0], 91);
            assert.strictEqual(bytes[bytes.length - 2], 91);
            assert.strictEqual(bytes[bytes.length - 1], 19);
            assert.strictEqual(socket.bufferedAmount, 0);
            socket.close(1000.5);
        };
    });
    assert.strictEqual(large.close.code, 1000);
    assert.strictEqual(large.close.wasClean, true);

    const limit = 4 * 1024 * 1024;
    const addition = 256 * 1024;
    let sentWhilePending = false;
    let poll;
    const echoed = [];
    const pressure = await conversation(base + '/ws/partial-send', undefined, socket => {
        socket.binaryType = 'arraybuffer';
        socket.onopen = () => {
            socket.send(payload(limit, 17));
            poll = setInterval(() => {
                const pending = socket.bufferedAmount;
                if (pending > 0 && pending <= limit - addition) {
                    clearInterval(poll);
                    sentWhilePending = true;
                    socket.send(payload(addition, 29));
                    socket.send('');
                    assert.strictEqual(socket.readyState, WebSocket.OPEN);
                    assert.strictEqual(socket.bufferedAmount, pending + addition);
                }
            }, 1);
        };
        socket.onclose = () => clearInterval(poll);
        socket.onmessage = event => {
            if (typeof event.data === 'string') {
                echoed.push(event.data);
                socket.close(1000);
                return;
            }
            const bytes = new Uint8Array(event.data);
            assert(bytes.every((byte, index) => byte === payloadByte(index, bytes[0])));
            echoed.push([bytes.length, bytes[0]]);
        };
    });
    assert(sentWhilePending, 'second send needs to observe partial progress');
    assert.deepStrictEqual(echoed, [[limit, 17], [addition, 29], '']);
    assert.strictEqual(pressure.close.code, 1000);
    assert.strictEqual(pressure.close.wasClean, true);

    const delayedClose = await conversation(base + '/ws/echo', undefined, socket => {
        socket.onopen = () => {
            socket.close(1000, 'after callback');
            finishSynchronousWork();
        };
    });
    assert.strictEqual(delayedClose.close.code, 1000);
    assert.strictEqual(delayedClose.close.reason, 'after callback');
    assert.strictEqual(delayedClose.close.wasClean, true);

    const waitingClose = await conversation(base + '/ws/late-close', undefined, socket => {
        socket.onopen = () => {
            socket.close(1000, 'pending reply');
            setTimeout(finishSynchronousWork, 20);
        };
    });
    assert.strictEqual(waitingClose.close.code, 1000);
    assert.strictEqual(waitingClose.close.reason, 'pending reply');
    assert.strictEqual(waitingClose.close.wasClean, true);

    let closeStarted;
    const silentClose = await conversation(base + '/ws/no-close-reply', undefined, socket => {
        socket.onopen = () => {
            closeStarted = performance.now();
            socket.close(1000);
        };
    });
    const closeWait = performance.now() - closeStarted;
    assert.deepStrictEqual(silentClose.events, ['open', 'error', 'close']);
    assert.strictEqual(silentClose.close.code, 1006);
    assert.strictEqual(silentClose.close.wasClean, false);
    assert(closeWait >= 4500 && closeWait < 6500, 'Fig times out while the TCP peer remains open');

    const closeDuringSend = await conversation(base + '/ws/close-during-send', undefined, socket => {
        socket.onopen = () => {
            socket.send(new Uint8Array(3584 * 1024).fill(71));
            socket.send(new Uint8Array(addition));
        };
    });
    assert.strictEqual(closeDuringSend.close.code, 1001);
    assert.strictEqual(closeDuringSend.close.wasClean, true);
    assert.strictEqual(closeDuringSend.socket.bufferedAmount, addition);
    const closeOrder = await fetch('http://127.0.0.1:' + port + '/close-during-send-outcome');
    assert.strictEqual(await closeOrder.text(), 'true');

    const resetPayload = payload(limit, 37);
    for (let i = 0; i < 17; i++) {
        const reset = await conversation(base + '/ws/reset-sending', undefined, socket => {
            socket.onopen = () => socket.send(resetPayload);
        });
        assert.deepStrictEqual(reset.events, ['open', 'error', 'close']);
        assert.strictEqual(reset.close.code, 1006);
        assert.strictEqual(reset.close.wasClean, false);
        assert.strictEqual(reset.socket.readyState, WebSocket.CLOSED);
        assert(reset.socket.bufferedAmount > 0, 'the reset happened with pending application bytes');
    }

    const many = Array.from({length: 15}, () => openSocket(base + '/ws/echo'));
    const last = openSocket({toString() {
        assert.throws(() => openSocket(base + '/ws/echo'), RangeError);
        return base + '/ws/echo';
    }});
    await Promise.all([...many, last].map(socket => new Promise(resolve => {
        socket.onclose = e => {
            assert.strictEqual(e.code, 1006);
            resolve();
        };
        socket.close();
    })));

    // More closed sockets than the native slot limit, each with a distinct owner.
    for (let i = 0; i < 18; i++) {
        const next = await conversation(base + '/ws/peer-close');
        assert(next.close.wasClean);
    }
    console.log('WebSocket integration passed');
}
main().catch(error => {
    for (const socket of sockets) {
        socket.close();
    }
    console.error(error);
    process.exitCode = 1;
});
