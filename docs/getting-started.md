---
title: Getting started
nav_order: 2
---

# Getting started

Fig currently targets Linux x86_64. There are no public release bundles yet.
If a maintainer has supplied a bundle, follow [Installation](distribution.md).
Building from source is covered in the
[contributor guide](https://github.com/potatosl/jsrt/blob/main/CONTRIBUTING.md);
use the Vex development build for a checkout that omits the test sources.

## Run JavaScript

Save this as `hello.js`:

```js
console.log('Hello from Fig');
```

Run the file, or evaluate a short expression directly:

```sh
fig hello.js
fig -e "console.log(1 + 1)"
```

`fig run hello.js` is an alternative form of the file command. Arguments after
the file name are passed to the script; `--` can separate script arguments:

```sh
fig hello.js -- first second
```

## Try JavaScript interactively

```text
$ fig repl
fig> const port = 8787;
fig> port + 1
8788
```

Each line runs in the same JavaScript session. Fig displays expression results
and keeps the prompt available after a syntax error or an exception from that
line. Timers and I/O callbacks can run while Fig waits for input.

Use `.help` for commands and `.exit` or Ctrl+D at an empty prompt to end the
session. Fig reads one line at a time and reserves `process.stdin` for the prompt.
You can also pipe lines into `fig repl` to evaluate them without prompts.

## Modules

CommonJS files can use `require`, `module.exports`, and supported Node.js built-in
modules. Use `.cjs` to explicitly select CommonJS.

Use `.mjs`, or `.js` in a package with `"type": "module"`, for ES modules:

```js
import path from 'node:path';

console.log(path.join('hello', 'world'));
```

The [compatibility guide](compatibility.md#modules) describes module-loading
restrictions. Install project dependencies with [the package installer](packages.md).

## CLI reference

| Command | Purpose |
| --- | --- |
| `fig app.js [--] [args...]` | Execute a file |
| `fig run app.js [--] [args...]` | Execute a file using the explicit subcommand |
| `fig -e '<script>' [--] [args...]` | Evaluate a script |
| `fig repl` | Evaluate JavaScript line by line in one session |
| `fig --check app.js` | Check syntax without executing the module body |
| `fig test [--] <file.js>...` | Run explicit files sequentially in separate processes |
| `fig --version` | Print the runtime version |
| `fig --info` | Print engine, native-library, ABI, and compiled-limit information |
| `fig --help` | Print command help |

The `test` subcommand runs files you supply. The runtime's regression suite
runs through the Wave build tool.

## Memory limits

The optional prefix `--memory-limit-mb` sets the process address-space soft limit:

```sh
fig --memory-limit-mb 4096 app.js
```

This limit includes JavaScriptCore's virtual address reservations. It is not an
RSS or JavaScript heap limit, and a low value can prevent engine initialization.
There is no JavaScript execution-time limit. See [Security](security.md).
