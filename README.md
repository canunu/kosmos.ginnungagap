# ginnungagap

The Compose project that holds what runs directly in Docker Desktop on Kosmos.

Today it holds one service, `yggdrasil`, the application edge. It exists as a named grouping rather than a bare `docker run` so that whatever comes next joins something that already has a name, a network, a deploy path and a startup path, instead of acquiring its own.

**The registry is deliberately not here**, though it briefly was. It sits below this project rather than beside the edge — the cluster pulls from it too — and it has to be running before anything here can start, which one project cannot express because Compose resolves every image before creating any container. It has a project of its own, in [kosmos.draupnir](https://github.com/canunu/kosmos.draupnir).

`ginnungagap` is a Norse name because it groups containers, and deliberately not a realm name, because those are reserved for Kubernetes namespaces. The reasoning is in [Conventions](https://github.com/canunu/kosmos.bootstrap/blob/main/docs/02_Conventions.md).

## Where it sits

```mermaid
graph TD
    CLIENT["LAN and WAN clients"]
    HERMES["hermes - HAProxy on the host, 80 and 443"]

    NODES["cluster nodes - containerd"]

    subgraph GAP["ginnungagap - this repository"]
        YGG["ginnungagap-yggdrasil-1 - image from kosmos.yggdrasil"]
    end

    GATEWAY["the Istio ingress gateway - 192.168.50.100"]
    DRAUPNIR["draupnir - its own project, on loopback 5000"]

    CLIENT -->|"TCP 443"| HERMES
    HERMES -->|"loopback 8443, PROXY protocol v2"| YGG
    YGG -->|"HTTPS, internal name in Host"| GATEWAY
    DRAUPNIR -.->|"the edge's image is pulled from here"| YGG
```

The dotted edge is the only surprising one: the edge's own image comes from a registry on the same host. That is not circular, and why is covered in [Bootstrapping](#bootstrapping).

## Responsibilities

| Does                                                     | Does not                                                                                                           |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| declare how `yggdrasil` is run: mounts, port, privileges | build the image or hold its configuration, which is [kosmos.yggdrasil](https://github.com/canunu/kosmos.yggdrasil) |
| pin the exact image versions deployed, with history      | decide what the images contain                                                                                     |
| name the project and its network                         | appear in any DNS name, because it names a grouping                                                                |
| build a resolved compose file and copy it to Kosmos      | bring itself up at login, which `atlas` does                                                                       |
| hold the only writable mount the edge has                | run the registry, which has a project of its own in [kosmos.draupnir](https://github.com/canunu/kosmos.draupnir)   |

## Layout

```
compose.template.yaml     the template: one service, its network, and bifrost
config/deployment.json    what varies, and the deployment record
tests/fixtures/           the deployment the suites resolve against
dist/compose.yaml         the built artifact, untracked, what Kosmos runs
scripts/build-compose.ts  the build
scripts/lib/              the configuration to environment mapping
tests/unit/               the project's invariants; no daemon needed
tests/docker/             what the daemon actually applied
```

`compose.template.yaml` carries its reasoning inline rather than repeating it here, so that the reason for a setting sits next to the setting.

## The build

`compose.template.yaml` is the template, not the artifact. `npm run build` resolves it against `config/deployment.json` and writes `dist/compose.yaml`, and that resolved file is what is deployed and what Kosmos runs.

**Nothing in the template names a path on Kosmos.** Every deployment-specific value is a placeholder: the image, the resource limits, and the two host roots the mounts hang off. That is what lets the test suites resolve the same template against directories they own, and it is why the file is named for what it is.

The transform is **`docker compose config` itself**, not a templating library. Compose already interpolates `${VAR}`, validates the schema, and emits canonical YAML, so there is no substitution code here to get wrong and no second opinion about what a valid project is. The template stays a valid compose file that can be run directly during development, with the variables supplied in the environment.

Two consequences, both accepted:

- **The artifact has no comments.** Compose reparses and reserialises, so the reasoning does not survive into `dist/`. The artifact is not where it is read.
- **An unset value fails on your machine, not on Kosmos.** The template uses the `${VAR:?}` form, so a missing image is a build failure during deploy rather than a container that will not start after a reboot.

`dist/` is not tracked. It is deterministic from two tracked inputs, so committing it would add churn without adding information.

### Configuration

`config/deployment.json` holds what varies. A service's settings become Compose variables mechanically, so `yggdrasil.logRetentionDays` is `YGGDRASIL_LOG_RETENTION_DAYS`:

```json
{
  "yggdrasil": {
    "image": "oci.amalthea.hades.kosmos.internal:5000/yggdrasil:<git-sha>",
    "logRetentionDays": 30,
    "cpuLimit": "2",
    "memoryLimit": "1g",
    "hostCertRoot": "/Users/typhon/certs",
    "hostLogRoot": "/Users/typhon/var/kosmos/yggdrasil",
    "hostStatusRoot": "/Users/typhon/var/kosmos/atlas/status"
  }
}
```

Adding a setting is an edit here and in `compose.template.yaml`. The build fails if either is missing the other, in both directions: a variable the configuration does not set, and a setting the compose file never uses. The second is the quieter mistake and the one that leaves dead configuration behind.

It is tracked, and that is the point. `git log -p -- config/deployment.json` is the deployment history, and a rollback is the previous value.

## The decisions worth knowing

An index, not the arguments. Each line says what was chosen and enough to recognise why; the reasoning lives once, either in the comment beside the setting in `compose.template.yaml` or in the platform documentation those comments point at. If you find the same argument in two of those places, one of them is wrong and it is probably this one.

| Choice                                            | Reason                                                                                                                                                                                |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pull_policy: missing` on the edge                | makes first bootstrap and steady state the same file, with no first-run branch                                                                                                        |
| immutable git SHA tags, never `latest`            | rollback is one line, and it is what makes `pull_policy: missing` safe                                                                                                                |
| configuration tracked, artifact not               | the pinned tag is the deployment record and wants history; the built file is derivable and would only add churn                                                                       |
| published to `127.0.0.1` only                     | the listener trusts a PROXY header from any source, which is only safe if nothing off-host can open the connection                                                                    |
| `read_only`, `cap_drop: ALL`, `no-new-privileges` | nothing writes outside the log mount and `/tmp`, so the container has no route to more than it started with                                                                           |
| `tmpfs` on `/tmp`, in long form                   | the image relocates the pid file and all five temp paths there so the root can be read only, and the size matters                                                                     |
| `stop_signal: SIGQUIT`                            | nginx's graceful shutdown. The default `SIGTERM` is its fast one and drops connections mid-deploy, which clients see                                                                  |
| network named `ginnungagap`                       | the project's own network, named for it                                                                                                                                               |
| `bifrost`, external, at `10.88.0.2`               | the edge's one way to `heimdall`'s Kanidm and `gjallarhorn`, which believe a forwarded client address from this address alone; shared, so `atlas` makes it rather than either project |
| `restart: on-failure`                             | `atlas` is the sole start authority; a daemon-initiated start would bypass its resource and readiness checks                                                                          |
| certificates mounted, never copied in             | a private key in an image is a private key in the registry and in every layer cache that pulled it                                                                                    |
| runtime limits in Compose, not the Dockerfile     | a Dockerfile builds an image; cgroup limits belong to whoever runs it, so this is the only place they can be asserted                                                                 |

## Bootstrapping

The edge's image comes from a registry on the same host, which looks circular and is not. The sequence that resolves it — build the first image on Kosmos, push it, let the local store carry the first run — is a host procedure and lives in [Bootstrapping](https://github.com/canunu/kosmos.bootstrap/blob/main/docs/bare_metal/08_GinnungagapSetup.md#bootstrapping-the-first-image).

What this repository contributes is one setting: **`pull_policy: missing`**. The image is built on Kosmos's own daemon at bootstrap, so the first run finds it in the local store; afterwards the forge builds it in the cluster and pushes it to the registry, and the same setting pulls it from there. One file, both cases, no first-run branch.

> **The registry has to be up first**, because on a cold image store `docker compose up -d` will try to pull the edge's image. It is a separate project precisely so that ordering is something `atlas` sequences rather than something this file has to caution about.

## Runtime prerequisites

The container fails clearly rather than mysteriously when one of these is missing, but it does fail.

| Requirement                                                            | Why                                                                                                                 |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Docker Desktop running                                                 | there is no daemon otherwise, and it is a GUI application that has to be set to start at login                      |
| `/Users/typhon/certs/canunu.me/canunu.me.fullchain.pem` and its `.key` | mounted as files, each with `create_host_path: false`, so a missing source stops the container with the path named  |
| `/Users/typhon/certs/kosmos-local-ca/kosmos-local-ca.crt`              | the authority that internal upstreams are verified against                                                          |
| `/Users/typhon/var/kosmos/yggdrasil` exists and is writable by uid 101 | the entrypoint checks both and exits with an explanation. The most likely first run failure                         |
| `yggdrasil.image` set in `config/deployment.json`                      | the build refuses to produce an artifact, with an explanation, while it is empty                                    |
| the images present locally or pullable                                 | see [Bootstrapping](#bootstrapping)                                                                                 |
| the registry running, if the edge's image is not already local         | it is a separate project; `atlas` starts it first. See [kosmos.draupnir](https://github.com/canunu/kosmos.draupnir) |
| `hermes` running                                                       | not needed to start, but nothing reaches the edge without it, since 8443 is loopback only                           |

## Bringing it up

On Kosmos, from the deployed directory, or with `npm run up` from a development machine, which runs the first two over ssh:

1. `cd ~/kosmos/ginnungagap`
2. `docker compose up -d`
3. `docker compose ps`

Expected result:

- one container, `ginnungagap-yggdrasil-1`, `running` and shortly afterwards `healthy`
- `docker network ls` lists `ginnungagap` and `bifrost`, and `docker network inspect bifrost` shows the container at `10.88.0.2`

The health status comes from the check `compose.template.yaml` defines against the container-local status listener, so `healthy` proves nginx is answering rather than merely that the process started.

## Deploying a new version

1. Push to `main` in `kosmos.yggdrasil`. The forge's `publish` workflow checks the repository on `sindri`, then builds the image on `surtr`, tagged with the commit, and pushes it to the registry
2. Set the new reference in `config/deployment.json`
3. Commit and push to `main`. The forge's `deploy` workflow, `.gitea/workflows/deploy.yml`, makes the checks `npm run deploy` makes and builds `compose.yaml` on `sindri`; then, on `talos`, it confirms the built file's sha256, copies it to `~/kosmos/ginnungagap`, brings the project up and waits for it to be healthy

The commit in step 3 is the approval to deploy, and the deployment record moves with it. A compose file that fails its own tests cannot reach Kosmos either way.

When the forge cannot, the same is done by hand: `npm run push:kosmos` in `kosmos.yggdrasil` for step 1, and after step 3, `npm run deploy`, which lints, runs the invariant suite, builds the artifact and only then copies it, then `npm run up`.

Compose recreates the container because the image reference changed, and does nothing if it did not. Rolling back is the same sequence with the previous value.

The public certificate rotates independently of all of this: `ouranos` renews it and rewrites the two files in place, and the `atlas` heartbeat reloads nginx. Nothing is rebuilt, nothing restarts, and no image reference changes. See [Reloading the edge](https://github.com/canunu/kosmos.bootstrap/blob/main/docs/bare_metal/11_KosmosStartup.md#reloading-the-edge).

## Development

### Tools

| Tool                                     | Role                                                                                             |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Node, from the flake's development shell | tooling only. Nothing here runs Node at deploy time or on Kosmos                                 |
| vitest and TypeScript                    | the test runner, and the language of the scripts, configuration and tests, type-checked by `tsc` |
| ESLint                                   | typescript-eslint's and vitest's rules on the tests                                              |
| commitlint and husky                     | conventional commits, enforced on `commit-msg`                                                   |
| lint-staged and prettier                 | formatting on `pre-commit`                                                                       |
| shellcheck                               | the git hooks, which are shell and easy to break. Required, not optional                         |

### Setup

1. `direnv allow`, which enters the flake's development shell, `kosmos.akmon`'s node shell
2. `npm install`

`npm install` runs `prepare`, which installs the git hooks. There is no separate step.

### Commands

| Command                 | Does                                                                        |
| ----------------------- | --------------------------------------------------------------------------- |
| `npm run build:release` | the validation gate: lint, the build and the unit suite                     |
| `npm run build`         | resolves `compose.template.yaml` into `dist/compose.yaml`                   |
| `npm test`              | the invariant suite. Needs the Docker CLI, not the daemon                   |
| `npm run test:docker`   | creates a container with a stand-in image and inspects it. Needs the daemon |
| `npm run lint`          | shell, formatting, `tsc` and ESLint                                         |
| `npm run format`        | applies formatting                                                          |
| `npm run deploy`        | the validation gate, then copy to Kosmos                                    |
| `npm run up`            | `docker compose up -d` on Kosmos, over ssh                                  |

**`npm run build:release` is the validation gate**: lint, the build and the unit suite, in that order, stopping at the first failure. The push hook, every pull request's `unit` job in `.gitea/workflows/checks.yml` and `npm run deploy` all run it; run it yourself before opening a pull request. The docker suite, on `fenrir`, gates a pull request as well.

### What is tested, and where

The scripts, the configuration files and the tests are TypeScript. Node runs the scripts and configuration from source, stripping their types; vitest runs the tests as two projects, `unit` and `docker`, in `vitest.config.ts`; and `tsc` type-checks all of it with `tsconfig.json`.

The unit suite runs against `docker compose config`, which is client side, so it works with Docker Desktop stopped and takes about a second. It asserts the project's invariants rather than its style, and most of them exist because something else depends on them.

The sharpest is the loopback binding. `kosmos.yggdrasil`'s nginx sets `set_real_ip_from 0.0.0.0/0` and trusts the PROXY protocol header from any source, which is safe only because nothing off-host can open that connection. Publishing on `0.0.0.0` would turn that trust into a client address spoofing vulnerability, silently, from a change in this repository. That test is the only place the two repositories are held together.

The docker suite asserts a different claim: that the daemon applied what Compose described. It uses `docker compose create` under a separate project name, so nothing has to start, no working image is needed, and a real `ginnungagap` on the same machine is never disturbed.

It deliberately does not build or exercise the `yggdrasil` image. That is covered by the docker suite in `kosmos.yggdrasil`. This repository tests the runtime contract around the image; that one tests the image.

### Git hooks

- `commit-msg`: conventional commit validation, scopes in `commitlint.config.ts`
- `pre-commit`: lint-staged
- `pre-push`: `npm run build:release`, the validation gate

Tests run on push rather than on commit. A series of commits then costs one test run instead of one each, and the commit hook stays quick enough that nobody reaches for `--no-verify` to get past it.

Push is also the only gate that sees everything going out. A push can carry commits made with `--no-verify`, rebased in from elsewhere, or written on a machine where the hooks were never installed, so nothing earlier is a guarantee about what is actually being pushed.

**The docker suite runs on every pull request into `main`, and by hand**, not in a hook. `.gitea/workflows/checks.yml` runs the validation gate on `sindri`, and the docker suite on `fenrir`, which gives each job a Docker daemon of its own; a pull request merges once both pass.

### Nothing else is advisory

Every other check fails rather than warns. A check that does not block is a check that accumulates violations until nobody reads its output any more.

| Check      | How it is made to fail                                                                                                                                                                        |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| prettier   | `--check` already exits non-zero on any unformatted file. Its `[warn]` prefix is a log label, not a soft outcome                                                                              |
| commitlint | `--strict` in the hook, which promotes warnings to failures. Without it, level 1 rules exit 0, and `@commitlint/config-conventional` ships several of its own at that level                   |
| shellcheck | a missing shellcheck fails the lint rather than skipping it. It is a declared tool here, so its absence is a broken environment, and skipping would mean the hooks quietly stop being checked |

The docker suite above is the single exception, and only because an unreachable daemon says nothing about the change being pushed. It reports why it could not run, since "not running" and "not permitted to connect" send you to look in different places.

## Conventions

- **Commit messages** are [conventional commits](https://www.conventionalcommits.org/en/v1.0.0/), with scopes enumerated in `commitlint.config.ts` and enforced by the `commit-msg` hook. Body lines wrap at 100 characters and never begin `word:`, which commitlint reads as a footer token and rejects.
- **Changes reach `main` by pull request**: commit on `dev`, push `dev`, and open a pull request from `dev` into `main`. `.gitea/workflows/checks.yml` runs the deploy's own checks on `sindri` and the docker suite on `fenrir`. Merges are fast-forward only, so `dev` must contain `main`: when `main` has moved, merge `origin/main` into `dev` and push that; never force-push `dev`. A merge to `main` that changes the deployment record or the template redeploys the edge — see [Deploying a new version](#deploying-a-new-version).

## Verification

1. `npm run build` writes `dist/compose.yaml` with the image reference resolved
2. `curl --haproxy-protocol -sI --resolve canunu.me:8443:127.0.0.1 https://canunu.me:8443/ping` reaches the edge directly
3. `curl -sI https://canunu.me/ping` reaches it through `hermes`
4. `ls -l /Users/typhon/var/kosmos/yggdrasil/` shows `yggdrasil.error.log` and a dated access log

The PROXY protocol flag in step 2 is not optional. Once the listener requires the header, a plain `curl` against the published port cannot complete a request, so its failure would mean nothing.

## Not covered here

- how the image is built, configured or tested: [kosmos.yggdrasil](https://github.com/canunu/kosmos.yggdrasil)
- what the names mean and why: [Conventions](https://github.com/canunu/kosmos.bootstrap/blob/main/docs/02_Conventions.md)
- installing Docker Desktop and Compose, the `/etc/hosts` entry, and the first push: the Kosmos setup documents in [kosmos.bootstrap](https://github.com/canunu/kosmos.bootstrap)
- bringing this up at login: `atlas`, in [kosmos.atlas](https://github.com/canunu/kosmos.atlas), described in [Kosmos Startup](https://github.com/canunu/kosmos.bootstrap/blob/main/docs/bare_metal/11_KosmosStartup.md)
- the host side of first bootstrap, including the directories this expects: [Ginnungagap Setup](https://github.com/canunu/kosmos.bootstrap/blob/main/docs/bare_metal/08_GinnungagapSetup.md)
