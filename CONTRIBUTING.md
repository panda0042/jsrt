# Contributing to Fig

Send issues and pull requests to [potatosl/jsrt](https://github.com/potatosl/jsrt).
For bug reports, include a minimal reproducer, your operating system, and the
output of `fig --version` and `fig --info` when available.

## Development setup

Development currently targets Linux x86_64. Install the dependencies needed for
your work:

| Task | Requirements |
| --- | --- |
| Wave source checks | `wavec`, its matching `std` library, and Vex |
| Native build | C11 and C++20 compilers, CMake, Make, libcurl >= 8.13.0 with TLS and asynchronous DNS, OpenSSL 3, and libarchive development files |
| JavaScriptCore build | Ninja, curl, tar, patch, sha256sum, Ruby 3, and ICU development files |
| Integration tests | Go for the HTTPS test peer; network access for TCP/TLS and public npm checks |
| Optional diagnostics | Valgrind for Worker lifecycle checks; actionlint for workflow validation |

libuv, llhttp, wjson, and wslay are included in `vendor/`.

The build tools use `wavec`, `cc`, and `c++` from `PATH`. Override them with
`JSRT_WAVEC`, `CC`, and `CXX`. Set `JSRT_STD_ROOT` if the matching standard library
is not in the `std` directory beside `wavec`; set `JSRT_GO` to select a Go compiler.

The repository includes `test.wave` and `tests/`, which are required by
`./bootstrap.sh build`, `test`, and `release`. Vex can build a development
executable from a source tree that omits the regression suite.

## Source checks

Run from the repository root.

```sh
export VEX_WAVEC=./tools/vex-wavec
vex fetch --locked
vex check --locked --offline
```

The compiler profile uses the matching `std` beside `wavec` by default.
Set `JSRT_STD_ROOT` when your standard library lives elsewhere. The
bootstrap accepts the same variable.

The checked toolchain is `wavec 0.2.1-pre-beta`, its matching standard library,
and `vex 0.0.2-beta`.

## Building and testing

Fig uses a patched JavaScriptCore based on WebKitGTK 2.54.1. Build the engine
with the following command.

```sh
./bootstrap.sh engine-build
```

The command verifies the upstream archive, applies the project patches, and
prints a `Candidate engine:` path. Set `JSRT_JSC_LIBRARY` to that path to build a
Vex development executable.

```sh
export JSRT_JSC_LIBRARY=/path/to/libJavaScriptCore.so
export VEX_WAVEC=./tools/vex-wavec
vex build --locked --offline
./target/vex/fig --info
```

Vex resolves the locked Wave packages and emits the Wave object. The repository
compiler profile sends the Linux x86-64 linker step to the Wave build tool for
JSC, libuv, llhttp, and the other native adapters. The final link requires that
compiler profile.

To build and run the complete regression suite in a checkout containing the
test sources, use the native build workflow.

```sh
export JSRT_JSC_LIBRARY=/path/to/libJavaScriptCore.so
./bootstrap.sh build --require-tcp --probe-worker-termination
./bootstrap.sh test --require-tcp --probe-worker-termination
./target/native/fig --info
```

The build publishes `target/native/fig` only after validation succeeds.
`--require-tcp` makes unavailable live socket checks fail rather than skip.
`--probe-worker-termination` also runs the isolated Worker termination diagnostic.

Additional checks are available when relevant to a change:

```sh
./bootstrap.sh test-npm --require-tcp
./bootstrap.sh worker-leaks 256
```

See [engine source and patches](docs/engine-source.md) for engine details and
[distribution](docs/distribution.md) for release and deployment commands.

GitHub's hosted validation uses an Ubuntu 26.04 runner and builds the matching
JavaScriptCore bridge. It runs the TCP suite through both entry points, checks
the locked Vex build, and validates the release and deployment paths. The
manual compatibility matrix accepts separately provisioned engines on a
self-hosted runner.

## Project layout

| Directory | Purpose |
| --- | --- |
| `src/main.wave` | Executable flow from CLI input to session status |
| `packages/fig_runtime/` | Wave host APIs, module loading, event loop, and resource management |
| `packages/npm_semver/` | Version parsing and range matching used by the installer |
| `tools/` | Build, validation, and deployment tools |
| `native/` | JavaScriptCore and native library ABI adapters and engine patches |
| `vendor/` | Third-party sources with their upstream notices and licenses |

See [Architecture](docs/architecture.md) for module boundaries. Use the existing
code style and [`.clang-format`](.clang-format) for C and C++ changes.

The root `vex.ws` declares `fig_runtime`. Its manifest declares `npm_semver` and
the vendored `wjson`. Keep new dependencies in the manifest of the package that
imports them and regenerate `vex.lock` with `vex fetch`. For native builds, keep
the dependency mappings in `tools/compiler.wave` in sync with the locked graph.

## Documentation

The English Markdown files in `docs/` are the site source. The site uses Jekyll
with the Just the Docs theme; no runtime toolchain is needed to edit or build it.
With Ruby 3.4 and Bundler installed:

```sh
cd docs
bundle install
bundle exec jekyll serve
```

Open `http://localhost:4000/jsrt/`. Use `bundle exec jekyll build` for a static
build in `docs/_site/`. Keep instructions about current behavior in the guide;
record change discussions and validation results in issues and pull requests.

The documentation workflow builds pull requests on a GitHub-hosted runner and
deploys the default branch to Pages. For the first deployment, a repository
maintainer must select **Settings > Pages > Source > GitHub Actions**. The site
uses `/jsrt` as its base path. Update `docs/_config.yml` if the repository name
or the canonical Pages URL changes.

`docs/distribution.md` and `docs/engine-source.md` are also included in release
bundles. Preserve these paths when reorganizing the site.

## Releases and runtime CI

Release tooling requires the test sources and selected engine described above.
The `Release artifact:` line identifies the archive produced by that invocation;
use that path for signing and host checks rather than picking an older archive
from `target/dist/`.

```sh
./bootstrap.sh release
./bootstrap.sh linux-check --archive /path/to/release.tar.gz --image 26.04
./bootstrap.sh sign-release --archive /path/to/release.tar.gz --key /path/to/private.pem --output /path/to/new-signatures
./bootstrap.sh verify-release --archive /path/to/release.tar.gz --public-key /path/to/trusted-public.pem --signature-directory /path/to/new-signatures
```

Signing uses Ed25519 over the archive's SHA-256 followed by a newline. Keep the
private key outside the checkout and supply the trusted verification key
independently of the archive. Host checks are described in
[Installation](docs/distribution.md).

The runtime's release, compatibility, and stability workflows are manual and
require a prepared self-hosted runner labeled `linux`, `x64`, and `jsrt-wave-jsc`,
including the test suite. Configure `JSRT_JSC_LIBRARY` for release/stability,
`JSRT_BASELINE_JSC_LIBRARY` and `JSRT_CANDIDATE_JSC_LIBRARY` for the compatibility
matrix, and optionally `JSRT_WAVEC` for the compiler. The release workflow can use
`JSRT_RELEASE_SIGNING_KEY_PATH` to select a separately managed signing key.

## Pull requests

Create a branch in your fork and target `main` in `potatosl/jsrt`. Keep each pull
request focused on one change. Describe the problem, the resulting behavior, and
the checks you ran, including any checks you could not run and why.

For runtime behavior changes, include a reproducer and regression coverage where
the test suite is available. Update the compatibility guide when supported APIs
or behavior change. For documentation changes, check links and examples.
