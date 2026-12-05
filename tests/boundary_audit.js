// Permanent regressions for Promise brands, iterator cleanup, parsing and UTF-8 decoding.
// Run with JavaScriptCore through: target/native/fig tests/boundary_audit.js
// Also runs through tests/suites/web_streams.wave during build and independent test.
const { parseArgs, types } = require('util');
const { on, EventEmitter } = require('events');
const { StringDecoder } = require('string_decoder');

let passed = 0;
let failed = 0;

function equal(actual, expected, message) {
    if (actual !== expected) {
        throw new Error(message + ': expected ' + String(expected) + ', got ' + String(actual));
    }
}

async function check(name, run) {
    try {
        await run();
        passed += 1;
        console.log('PASS', name);
    } catch (error) {
        failed += 1;
        console.log('FAIL', name, error.message);
    }
}

async function main() {
    await check('control: ordinary Promise branding', () => {
        equal(types.isPromise(Promise.resolve(1)), true, 'Promise brand');
        equal(types.isPromise({}), false, 'ordinary object brand');
    });

    await check('Promise branding does not call a constructor getter', () => {
        const promise = Promise.resolve(1);
        let reads = 0;
        Object.defineProperty(promise, 'constructor', {
            get() {
                reads += 1;
                throw new Error('constructor getter');
            }
        });
        const result = types.isPromise(promise);
        equal(reads, 0, 'constructor getter calls');
        equal(result, true, 'actual Promise brand');
    });

    await check('structuredClone rejects a Promise with a throwing constructor', () => {
        const promise = Promise.resolve(1);
        Object.defineProperty(promise, 'constructor', {
            get() {
                throw new Error('constructor getter');
            }
        });
        let rejected = false;
        try {
            structuredClone(promise);
        } catch (error) {
            rejected = error.name === 'DataCloneError';
        }
        equal(rejected, true, 'unsupported Promise rejection');
    });

    await check('Promise brands ignore prototypes, tags, species and proxy traps', () => {
        const promise = Promise.resolve(1);
        let reads = 0;
        Object.defineProperty(promise, Symbol.toStringTag, {
            get() {
                reads += 1;
                throw new Error('tag getter');
            }
        });
        Object.setPrototypeOf(promise, null);
        const proxy = new Proxy(promise, {
            get() {
                reads += 1;
                throw new Error('proxy getter');
            },
            getPrototypeOf() {
                reads += 1;
                throw new Error('proxy prototype');
            }
        });
        equal(types.isPromise(promise), true, 'Promise with no prototype');
        equal(types.isPromise(proxy), false, 'proxy is not a Promise');
        equal(types.isPromise(Object.create(Promise.prototype)), false, 'forged prototype');
        equal(types.isPromise({ [Symbol.toStringTag]: 'Promise' }), false, 'forged tag');
        class Derived extends Promise {
            static get [Symbol.species]() {
                reads += 1;
                throw new Error('species getter');
            }
        }
        equal(types.isPromise(new Derived(resolve => resolve(1))), true, 'Promise subclass');
        equal(reads, 0, 'user callbacks during branding');
    });

    await check('control: short option groups below the boundary', () => {
        const result = parseArgs({
            args: ['-aaa'],
            options: { a: { type: 'boolean', multiple: true } }
        });
        equal(result.values.a.length, 3, 'option count');
    });

    await check('short option group does not discard an unknown suffix', () => {
        let rejected = false;
        try {
            parseArgs({
                args: ['-' + 'a'.repeat(64) + 'z'],
                options: { a: { type: 'boolean', multiple: true } }
            });
        } catch (error) {
            // An explicit limit error is also preferable to silent truncation.
            rejected = true;
        }
        equal(rejected, true, 'strict parser rejects or explicitly limits input');
    });

    await check('long short-option groups retain all options and trailing values', () => {
        for (const count of [63, 64, 65, 100, 256]) {
            const result = parseArgs({
                args: ['-' + 'a'.repeat(count) + 'nvalue'],
                options: {
                    a: { type: 'boolean', multiple: true },
                    name: { type: 'string', short: 'n' }
                },
                tokens: true
            });
            equal(result.values.a.length, count, 'boolean count at ' + count);
            equal(result.values.name, 'value', 'trailing string option at ' + count);
            equal(result.tokens.length, count + 1, 'token count at ' + count);
        }
    });

    await check('unsupported multibyte short names fail without recursive expansion', () => {
        let rejected = false;
        try {
            parseArgs({ args: ['-é'], strict: false });
        } catch (error) {
            rejected = error.code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE';
        }
        equal(rejected, true, 'explicit unsupported short name error');
    });

    await check('argument lookahead preserves the first getter exception', () => {
        const marker = new Error('first getter exception');
        const args = ['--name'];
        let reads = 0;
        Object.defineProperty(args, 1, {
            get() {
                reads += 1;
                if (reads === 1) {
                    throw marker;
                }
                return 'later value';
            }
        });
        let caught;
        try {
            parseArgs({ args, options: { name: { type: 'string' } } });
        } catch (error) {
            caught = error;
        }
        equal(caught === marker, true, 'original exception identity');
        equal(reads, 1, 'getter reads after failure');
    });

    await check('events.on rolls back partial listener registration', () => {
        const emitter = new EventEmitter();
        const marker = new Error('registration failure');
        const failRegistration = name => {
            if (name === 'error') {
                throw marker;
            }
        };
        emitter.on('newListener', failRegistration);
        let caught;
        let remaining;
        try {
            on(emitter, 'data');
        } catch (error) {
            caught = error;
        } finally {
            remaining = emitter.listenerCount('data');
            emitter.removeListener('newListener', failRegistration);
            emitter.removeAllListeners();
        }
        equal(caught === marker, true, 'registration exception identity');
        equal(remaining, 0, 'orphaned data listeners');
    });

    await check('events.on finishes cleanup after a removeListener exception', async () => {
        const emitter = new EventEmitter();
        const iterator = on(emitter, 'data');
        const failRemoval = name => {
            if (name === 'data') {
                throw new Error('removal failure');
            }
        };
        emitter.on('removeListener', failRemoval);
        try {
            await iterator.return();
        } catch (error) {
            // The callback error may propagate, but cleanup must remain recoverable.
        }
        emitter.removeListener('removeListener', failRemoval);
        await iterator.return();
        const remaining = emitter.listenerCount('error');
        emitter.removeAllListeners();
        equal(remaining, 0, 'error listeners after cleanup retry');
    });

    await check('registration rollback preserves the first error when cleanup also throws', () => {
        const emitter = new EventEmitter();
        const first = new Error('registration failure');
        emitter.on('newListener', name => {
            if (name === 'error') {
                throw first;
            }
        });
        emitter.on('removeListener', name => {
            if (name === 'data') {
                throw new Error('cleanup failure');
            }
        });
        let caught;
        try {
            on(emitter, 'data');
        } catch (error) {
            caught = error;
        }
        const remaining = emitter.listenerCount('data');
        emitter.removeAllListeners('newListener');
        emitter.removeAllListeners('removeListener');
        emitter.removeAllListeners();
        equal(caught === first, true, 'first exception identity during rollback');
        equal(remaining, 0, 'data listeners after throwing cleanup');
    });

    await check('registration rollback handles on attaching before it throws', () => {
        const emitter = new EventEmitter();
        const register = emitter.on;
        const marker = new Error('failure after attachment');
        emitter.on = function(name, listener) {
            register.call(this, name, listener);
            throw marker;
        };
        let caught;
        try {
            on(emitter, 'data');
        } catch (error) {
            caught = error;
        }
        equal(caught === marker, true, 'original registration error');
        equal(emitter.listenerCount('data'), 0, 'attached data listeners after rollback');
    });

    await check('cleanup retries a removal that threw before removing the listener', async () => {
        const emitter = new EventEmitter();
        const remove = emitter.removeListener;
        const marker = new Error('failure before removal');
        let fail = true;
        emitter.removeListener = function(name, listener) {
            if (name === 'data' && fail) {
                fail = false;
                throw marker;
            }
            return remove.call(this, name, listener);
        };
        const iterator = on(emitter, 'data');
        let caught;
        try {
            await iterator.return();
        } catch (error) {
            caught = error;
        }
        const remaining = emitter.listenerCount('data');
        await iterator.return();
        equal(caught === marker, true, 'first cleanup error');
        equal(remaining, 1, 'failed removal remains available to retry');
        equal(emitter.listenerCount('data'), 0, 'data listeners after retry');
        equal(emitter.listenerCount('error'), 0, 'error listeners after retry');
    });

    await check('control: ordinary iterator cancellation', async () => {
        const emitter = new EventEmitter();
        const controller = new AbortController();
        const iterator = on(emitter, 'data', { signal: controller.signal });
        const result = iterator.next().then(() => 'resolved', error => error.name);
        controller.abort();
        equal(await result, 'AbortError', 'pending next rejection');
        equal(emitter.listenerCount('data'), 0, 'cancelled data listeners');
    });

    await check('iterator cancellation runs before user abort listeners', async () => {
        const emitter = new EventEmitter();
        const controller = new AbortController();
        let observed;
        controller.signal.addEventListener('abort', () => {
            observed = emitter.listenerCount('data');
        });
        const iterator = on(emitter, 'data', { signal: controller.signal });
        controller.abort();
        await iterator.return();
        equal(observed, 0, 'data listeners observed during abort');
    });

    await check('iterator cancellation survives a replaced addEventListener', async () => {
        const emitter = new EventEmitter();
        const controller = new AbortController();
        controller.signal.addEventListener = () => {};
        const iterator = on(emitter, 'data', { signal: controller.signal });
        controller.abort();
        const remaining = emitter.listenerCount('data');
        delete controller.signal.addEventListener;
        await iterator.return();
        equal(remaining, 0, 'data listeners after abort');
    });

    await check('abort during newListener does not attach an orphaned listener', async () => {
        const emitter = new EventEmitter();
        const controller = new AbortController();
        emitter.on('newListener', name => {
            if (name === 'data') {
                controller.abort('during registration');
            }
        });
        const iterator = on(emitter, 'data', { signal: controller.signal });
        const result = await iterator.next().then(() => 'resolved', error => error.name);
        const remaining = emitter.listenerCount('data') + emitter.listenerCount('error');
        await iterator.return();
        equal(result, 'AbortError', 'terminal iterator error');
        equal(remaining, 0, 'listeners after reentrant abort');
    });

    await check('iterator cancellation ignores public aborted and reason getters', async () => {
        const emitter = new EventEmitter();
        const controller = new AbortController();
        const reason = {};
        let reads = 0;
        for (const key of ['aborted', 'reason']) {
            Object.defineProperty(controller.signal, key, {
                get() {
                    reads += 1;
                    throw new Error('public signal getter');
                }
            });
        }
        const iterator = on(emitter, 'data', { signal: controller.signal });
        const result = iterator.next().then(() => null, error => error);
        controller.abort(reason);
        const error = await result;
        equal(error.name, 'AbortError', 'abort rejection');
        equal(error.cause === reason, true, 'private abort reason');
        equal(reads, 0, 'public signal getter calls');
        equal(emitter.listenerCount('data'), 0, 'listeners after private cancellation');
    });

    await check('control: valid UTF-8 split across chunks', () => {
        const decoder = new StringDecoder('utf8');
        equal(decoder.write(Buffer.from([0xe2, 0x82])), '', 'incomplete valid prefix');
        equal(decoder.end(Buffer.from([0xac])), '\u20ac', 'completed euro sign');
    });

    await check('invalid UTF-8 preserves each replacement across chunks', () => {
        for (const bytes of [[0xe0, 0x80], [0xed, 0xa0], [0xf4, 0x90], [0xf0, 0x80]]) {
            const decoder = new StringDecoder('utf8');
            const chunk = Buffer.from(bytes);
            const output = decoder.write(chunk) + decoder.end();
            equal(output, chunk.toString('utf8'), 'byte sequence ' + bytes.join(','));
        }
    });

    await check('UTF-8 decoding agrees across every split of boundary sequences', () => {
        const cases = [
            [0xe0, 0x80], [0xed, 0xa0], [0xf4, 0x90], [0xf0, 0x80],
            [0xe0, 0xa0], [0xed, 0x9f], [0xf0, 0x90], [0xf4, 0x8f],
            [0xe0, 0x80, 0x80], [0xed, 0xa0, 0x80],
            [0xf4, 0x90, 0x80, 0x80], [0xf0, 0x80, 0x80, 0x80],
            [0xe2, 0x82, 0xac], [0xf0, 0x9f, 0x98, 0x80],
            [0x61, 0xe0, 0x80, 0x62], [0xff, 0x80, 0xe2, 0x82]
        ];
        for (const bytes of cases) {
            const input = Buffer.from(bytes);
            const expected = input.toString('utf8');
            for (let split = 0; split <= input.length; split += 1) {
                const decoder = new StringDecoder('utf8');
                const output = decoder.write(input.subarray(0, split)) + decoder.end(input.subarray(split));
                equal(output, expected, 'split ' + split + ' of ' + bytes.join(','));
            }
        }
    });

    console.log('boundary audit:', passed, 'passed,', failed, 'failed');
    process.exitCode = failed > 0 ? 1 : 0;
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
