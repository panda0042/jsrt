// Server integration fixture for the required TCP suite.
const http = require('node:http');
const fs = require('node:fs');

function check(value, message) {
    if (!value) throw Error(message);
}

if (process.argv[2] === 'self') {
    const server = http.createServer({keepAlive: true, keepAliveTimeout: 30}, (request, response) => {
        response.end('ordinary HTTP');
    });
    check(server.websocket('/ws', (socket, request) => {
        check(socket instanceof WebSocket && socket.readyState === WebSocket.OPEN, 'accepted socket');
        check(request.url === '/ws?query=1' && request.httpVersion === '1.1', 'request metadata');
        check(socket.protocol === 'fig-v2' && socket.url.endsWith('/ws?query=1'), 'socket metadata');
        socket.binaryType = 'arraybuffer';
        socket.addEventListener('message', event => {
            check(event instanceof MessageEvent, 'message event');
            if (typeof event.data === 'string') {
                socket.send(event.data);
            } else {
                const data = new Uint8Array(event.data);
                check(data.length === 3 && data[1] === 255, 'inbound arraybuffer');
                socket.send(new Uint8Array(262144).fill(42));
                check(socket.bufferedAmount === 262144, 'buffered outgoing bytes');
                socket.close(1000, 'done');
            }
        });
        socket.onclose = event => {
            check(event instanceof CloseEvent && event.code === 1000 && event.wasClean &&
                socket.readyState === WebSocket.CLOSED, 'server clean close');
            console.log('server close');
        };
    }, {protocols: ['fig-v2', 'fig-v1']}) === server, 'route registration returns the server');
    const watchdog = setTimeout(() => { throw Error('WebSocket self test timed out'); }, 5500);
    server.listen(0, '127.0.0.1', async () => {
        const address = '127.0.0.1:' + server.address().port;
        const response = await fetch('http://' + address + '/health');
        check(await response.text() === 'ordinary HTTP', 'HTTP over the same listener');
        const client = new WebSocket('ws://' + address + '/ws?query=1', ['fig-v1', 'fig-v2']);
        client.onerror = () => { throw Error('Fig WebSocket client failed'); };
        client.onopen = () => {
            check(client.protocol === 'fig-v2', 'subprotocol preference');
            setTimeout(() => client.send('fig 한글'), 75);
        };
        let messages = 0;
        client.onmessage = async event => {
            messages++;
            if (typeof event.data === 'string') {
                check(event.data === 'fig 한글', 'text echo');
                client.send(new Uint8Array([1, 255, 2]));
            } else {
                const data = new Uint8Array(await event.data.arrayBuffer());
                check(data.length === 262144 && data.every(value => value === 42), 'complete binary before close');
                console.log('text and binary');
            }
        };
        client.onclose = event => {
            check(messages === 2 && event.code === 1000 && event.reason === 'done' && event.wasClean, 'client clean close');
            server.close(() => {
                clearTimeout(watchdog);
                console.log('listener closed');
            });
        };
    });
} else if (process.argv[2] === 'force') {
    const server = http.createServer();
    server.websocket('/ws', socket => {
        socket.onclose = event => {
            check(socket.readyState === WebSocket.CLOSED && event.code === 1006 && !event.wasClean,
                'forced close event');
            console.log('force closed');
            server.close();
        };
        server.closeAllConnections();
        check(socket.readyState === WebSocket.CLOSING, 'forced close changes state immediately');
        console.log('force closing');
    });
    server.listen(0, '127.0.0.1', () => {
        new WebSocket('ws://127.0.0.1:' + server.address().port + '/ws');
    });
} else if (process.argv[2] === 'dynamic-errors') {
    const server = http.createServer();
    server.websocket('/auth', () => { throw Error('asynchronous authorization upgraded'); }, {
        authorize() {
            server.once('error', (error, detail) => {
                check(error.message === 'dynamic authorization' && detail.phase === 'authorize',
                    'newly registered authorization error listener');
                console.log('dynamic authorization');
            });
            return Promise.reject(Error('dynamic authorization'));
        }
    });
    server.websocket('/ws', socket => {
        socket.onmessage = () => {
            server.once('error', (error, detail) => {
                check(error.message === 'dynamic message' && detail.phase === 'message',
                    'newly registered message error listener');
                console.log('dynamic message');
            });
            throw Error('dynamic message');
        };
    });
    server.listen(0, '127.0.0.1', () => {
        const url = 'ws://127.0.0.1:' + server.address().port;
        const denied = new WebSocket(url + '/auth');
        denied.onclose = first => {
            check(first.code === 1006, 'dynamic authorization failed before upgrade');
            const socket = new WebSocket(url + '/ws');
            socket.onopen = () => socket.send('start');
            socket.onclose = event => {
                check(event.code === 1011, 'dynamic message exception closes the socket');
                server.close();
            };
        };
    });
} else if (process.argv[2] === 'async-errors') {
    const server = http.createServer((request, response) => response.end('still serving'));
    const reported = [];
    let followingListener = false;
    let oldSocket;
    let rejectOld;
    let replacement;
    let oldClosed;
    const oldFinished = new Promise(resolve => { oldClosed = resolve; });
    let reportLate;
    const lateReport = new Promise(resolve => { reportLate = resolve; });
    class ObservedPromise extends Promise {
        static get [Symbol.species]() { throw Error('callback observer read species'); }
    }

    server.on('error', (error, details) => {
        if (error.message === 'late rejection') {
            check(details.phase === 'message' && details.request === null && details.socket === oldSocket &&
                oldSocket.readyState === WebSocket.CLOSED && replacement.readyState === WebSocket.OPEN,
                'late rejection identifies the closed socket while its replacement stays open');
            reportLate();
            return;
        }
        if (error.message === 'rejected while closing') {
            check(details.phase === 'handler' && details.request.url === '/self-close' &&
                details.socket.readyState === WebSocket.CLOSING, 'failure preserves the active Close handshake');
            return;
        }
        check(details.socket.readyState === WebSocket.CLOSING, 'active endpoint closes before reporting');
        if (details.phase === 'handler') {
            check(details.request.url === '/handler', 'async handler request metadata');
        } else {
            check(details.phase === 'message' && details.request === null && followingListener,
                'async message error preserves later listener and message metadata');
        }
        reported.push(error.message);
    });
    server.websocket('/handler', (socket, request) => {
        return new ObservedPromise((resolve, reject) => reject(Error('immediate handler rejection')));
    });
    server.websocket('/message', socket => {
        const listener = {
            async handleEvent(event) {
                check(this === listener && event.data === 'trigger', 'EventTarget object listener receives event');
                await new Promise(resolve => setTimeout(resolve, 30));
                throw Error('async message rejection');
            }
        };
        socket.addEventListener('message', listener);
        socket.addEventListener('message', () => { followingListener = true; });
    });
    server.websocket('/mixed', socket => {
        socket.addEventListener('message', () => { throw Error('synchronous first failure'); });
        socket.addEventListener('message', async () => { throw Error('asynchronous second failure'); });
    });
    server.websocket('/self-close', socket => {
        socket.close(3001, 'first close');
        return Promise.reject(Error('rejected while closing'));
    });
    server.websocket('/old', socket => {
        oldSocket = socket;
        socket.onclose = oldClosed;
        socket.onmessage = () => {
            const pending = new Promise((resolve, reject) => { rejectOld = reject; });
            socket.send('pending');
            return pending;
        };
    });
    server.websocket('/new', socket => {
        replacement = socket;
        socket.onmessage = event => socket.send(event.data);
        socket.send('ready');
        return {get then() { throw Error('callback observer inspected a thenable'); }};
    });

    const watchdog = setTimeout(() => { throw Error('async WebSocket fixture timed out'); }, 5000);
    server.listen(0, '127.0.0.1', async () => {
        const address = '127.0.0.1:' + server.address().port;
        const url = 'ws://' + address;
        function failure(path, send) {
            return new Promise(resolve => {
                const socket = new WebSocket(url + path);
                if (send) socket.onopen = () => socket.send('trigger');
                socket.onclose = event => {
                    check(event.code === 1011 && event.wasClean, 'callback failure closes only its connection');
                    resolve();
                };
            });
        }
        await failure('/handler', false);
        await failure('/message', true);
        await failure('/mixed', true);
        check(reported.join('|') ===
            'immediate handler rejection|async message rejection|synchronous first failure|asynchronous second failure',
            'one report per failure, with synchronous errors before the Promise checkpoint');
        await new Promise(resolve => {
            const socket = new WebSocket(url + '/self-close');
            socket.onclose = event => {
                check(event.code === 3001 && event.reason === 'first close' && event.wasClean,
                    'async failure cannot override an active Close');
                resolve();
            };
        });
        await new Promise(resolve => {
            const socket = new WebSocket(url + '/old');
            socket.onopen = () => socket.send('wait');
            socket.onmessage = () => socket.close(1000);
            socket.onclose = event => {
                check(event.code === 1000 && event.wasClean, 'original connection closed cleanly');
                resolve();
            };
        });
        await oldFinished;
        await new Promise(resolve => {
            const socket = new WebSocket(url + '/new');
            socket.onmessage = async event => {
                if (event.data === 'ready') {
                    rejectOld(Error('late rejection'));
                    await lateReport;
                    socket.send('round trip');
                } else {
                    check(event.data === 'round trip', 'replacement remains usable');
                    socket.close(1000);
                }
            };
            socket.onclose = event => {
                check(event.code === 1000 && event.wasClean, 'replacement closes cleanly');
                resolve();
            };
        });
        const response = await fetch('http://' + address + '/health');
        check(await response.text() === 'still serving', 'HTTP survives async WebSocket failures');
        server.close(() => {
            clearTimeout(watchdog);
            console.log('async WebSocket errors isolated');
        });
    });
} else if (process.argv[2] === 'observer-error' || process.argv[2] === 'removed-observer') {
    const server = http.createServer();
    const mode = process.argv[2];
    function errorListener(error) {
        check(error.message === 'original authorization', 'original rejection reaches the error listener');
        throw Error('authorization listener failed');
    }
    server.on('error', errorListener);
    server.websocket('/ws', () => { throw Error('pending authorize upgraded'); }, {
        authorize() {
            return new Promise((resolve, reject) => {
                setTimeout(() => {
                    if (mode === 'removed-observer') {
                        server.removeListener('error', errorListener);
                        reject(Error('unhandled authorization after listener removal'));
                    } else {
                        reject(Error('original authorization'));
                    }
                }, 25);
            });
        }
    });
    server.listen(0, '127.0.0.1', () => {
        new WebSocket('ws://127.0.0.1:' + server.address().port + '/ws');
    });
} else if (process.argv[2] === 'unhandled' || process.argv[2] === 'unhandled-message' ||
    process.argv[2] === 'unhandled-async-message') {
    const server = http.createServer();
    if (process.argv[2] === 'unhandled') {
        server.websocket('/ws', () => {}, {
            authorize() { throw Error('unhandled WebSocket authorization'); }
        });
    } else if (process.argv[2] === 'unhandled-message') {
        server.websocket('/ws', socket => {
            socket.onmessage = () => { throw Error('unhandled WebSocket message'); };
        });
    } else {
        server.websocket('/ws', socket => {
            socket.onmessage = async () => { throw Error('unhandled async WebSocket message'); };
        });
    }
    server.listen(0, '127.0.0.1', () => {
        const socket = new WebSocket('ws://127.0.0.1:' + server.address().port + '/ws');
        socket.onopen = () => socket.send('start');
    });
} else {
    const reported = [];
    let followingListener = false;
    let speciesReads = 0;
    let lateClose = 'pending';
    class AuthorizationPromise extends Promise {
        static get [Symbol.species]() {
            speciesReads++;
            throw Error('authorization Promise species must not run');
        }
    }
    const server = http.createServer({keepAlive: true, keepAliveTimeout: 250}, (request, response) => {
        if (request.url === '/error-summary') {
            check(speciesReads === 0, 'authorization observer never reads Symbol.species');
            response.end(reported.join('|'));
            return;
        }
        if (request.url === '/late-close-summary') {
            response.end(lateClose);
            return;
        }
        response.end('ordinary HTTP');
        if (request.url === '/shutdown') {
            setTimeout(() => server.close(() => console.log('listener closed')), 30);
        }
    });
    function attach(socket) {
        socket.onmessage = event => socket.send(event.data);
    }
    server.on('error', (error, detail) => {
        check(error instanceof Error, 'original WebSocket callback error');
        if (detail.phase === 'authorize') {
            check(detail.socket === null && detail.request.url.startsWith('/error-'), 'authorization error details');
        } else {
            check(detail.socket instanceof WebSocket && detail.socket.readyState === WebSocket.CLOSING,
                'socket error details and closing state');
            if (detail.phase === 'message') {
                check(detail.request === null && followingListener, 'later EventTarget listener still ran');
            }
        }
        reported.push(detail.phase + ':' + error.message);
        if (error.message === 'close from error') {
            server.closeAllConnections();
        }
    });
    server.websocket('/ws', attach);
    server.websocket('/secure', attach, {
        origins: ['https://fig.example'],
        protocols: ['second', 'first'],
        authorize: request => request.headers.authorization === 'Bearer fig' && request.protocol === 'second'
    });
    server.websocket('/async', () => { throw Error('async authorize upgraded'); }, {authorize: async () => true});
    server.websocket('/error-authorize', () => { throw Error('throwing authorize upgraded'); }, {
        authorize() { throw Error('synchronous authorization'); }
    });
    server.websocket('/error-promise', () => { throw Error('rejecting authorize upgraded'); }, {
        authorize: async () => { throw Error('rejected authorization'); }
    });
    server.websocket('/error-species', () => { throw Error('Promise subclass authorize upgraded'); }, {
        authorize: () => new AuthorizationPromise((resolve, reject) => reject(Error('subclass authorization')))
    });
    server.websocket('/error-reenter', () => { throw Error('reentrant authorize upgraded'); }, {
        authorize() { throw Error('close from error'); }
    });
    server.websocket('/error-handler', () => { throw Error('connection handler'); });
    server.websocket('/error-message', socket => {
        socket.onmessage = () => { throw Error('message listener'); };
        socket.addEventListener('message', () => { followingListener = true; });
    });
    server.websocket('/late-close', socket => {
        socket.onclose = event => { lateClose = event.code + '/' + event.wasClean; };
        socket.onmessage = () => { throw Error('closing connection delivered another message'); };
        socket.close(1000);
        setTimeout(() => {
            const start = performance.now();
            while (performance.now() - start < 5200) {}
        }, 20);
    });
    server.websocket('/cancel', () => { throw Error('closed authorize upgraded'); }, {
        authorize() {
            server.closeAllConnections();
            return true;
        }
    });
    server.websocket('/pressure', socket => {
        for (let i = 0; i < 257; i++) socket.send('');
        check(socket.readyState === WebSocket.CLOSING, 'outgoing queue limit');
    });
    const failure = Error('route rollback');
    let duplicate = false;
    try {
        server.websocket('/reentrant', attach, {
            get authorize() {
                try { server.websocket('/reentrant', attach); }
                catch (error) { duplicate = error instanceof TypeError; }
                throw failure;
            }
        });
        throw Error('route getter should have thrown');
    } catch (error) {
        check(error === failure && duplicate, 'reserve route before option getters');
    }
    server.websocket('/reentrant', attach);
    let invalidOrigin = false;
    try {
        server.websocket('/invalid-origin', attach, {origins: ['https://fig.example/']});
    } catch (error) {
        invalidOrigin = error instanceof TypeError;
    }
    check(invalidOrigin, 'an origin allowlist entry with a path is rejected');
    server.websocket('/invalid-origin', attach, {origins: ['https://fig.example', 'null']});
    server.listen(0, '127.0.0.1', () => fs.writeFileSync(process.argv[2], String(server.address().port)));
}
