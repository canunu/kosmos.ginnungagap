# Working in kosmos.ginnungagap

`README.md` is the reference. Its Development section has the tools, the commands,
what is tested where, and why each check blocks rather than warns; `The build`
covers the source-to-artefact split. Nothing below repeats those — this file is only
what changes when an agent is the one working.

## Invoking commands

The toolchain is this repository's Nix development shell, which direnv enters for
a person on `cd`. An agent's commands run in fresh shells that never load direnv,
so run tools through it: `direnv exec . <command>`.

`npm test` needs the Docker CLI but not the daemon, so it runs sandboxed. **`npm
run test:docker` needs the daemon**, which the sandbox cannot reach, so it requires
an unsandboxed command. It is safe to run: it uses a stand-in image under a
separate project name and tears down after itself, so a real `ginnungagap` on the
same machine is untouched.

## Suites that start containers

- **One suite at a time per container name.** A suite's `afterAll` removes its
  containers by name, so a second run started before the first has finished removes
  the first one's mid-test, and the failure reads as `ECONNREFUSED`.
- **Give every container on a suite network an explicit address when the
  configuration under test names addresses.** Docker hands the subnet's lowest free
  address to the first container without one, which is the address a literal in the
  configuration may name.
- **The configuration under test is the artefact.** A stand-in rewritten for the
  suite tests the stand-in.

## Commit messages

Conventional commits, with scopes from `commitlint.config.ts`. Body lines wrap at
100 characters and never begin `word:`, which commitlint reads as a footer token and
rejects on `footer-leading-blank`. Use a repeated `-m` for paragraphs or pass the
message on stdin with `git commit -F -` and a quoted heredoc. Do not reach for
`--no-verify` — it also switches off the commit message hook.

## Changes reach main by pull request

`main` is protected: commit on `dev`, push `dev`, and open a pull request from `dev`
into `main`. The `.gitea/workflows/checks.yml` runs lint and the unit suite on
`sindri` and the docker suite on `fenrir`; it merges fast-forward once they pass. A
merge to `main` redeploys the edge when the deployment record or template changes.
**Merges are fast-forward only, so `dev` must contain `main`** — when `main` has
moved, merge `origin/main` into `dev` and push that; never force-push `dev`.

## Two failures that are not defects

`npm run build` fails on an unset `yggdrasil.image`. That is the `${VAR:?}` guard
working as designed. Distinguish it from a real failure when reporting.

A variable set in `config/deployment.json` and unused in `compose.template.yaml`, or the
reverse, fails the build in both directions on purpose. It means a half-finished
change, not a broken build.

## Edits that look harmless and are not

**Comments in `compose.template.yaml` never reach Kosmos.** `docker compose config` reparses
and reserialises, so `dist/compose.yaml` carries none of them. That makes the
comments here the only copy of their reasoning — there is no annotated artefact
downstream to fall back on — and it means a comment edit cannot change what is
deployed. Trim them for duplication or staleness, not for size.

Two comments are load bearing beyond their text: the `${HOME}` in the certificate
mount block, and the `${VAR:?}` in the header. Both are what `stripComments` in
`scripts/lib/deployment.ts` exists for, and its docstring cites the first — without
it the build reports `HOME` and `VAR` as variables the configuration does not set.
Remove both and that docstring becomes false.

**The loopback binding is a cross-repository invariant.** `kosmos.yggdrasil`'s
nginx sets `set_real_ip_from 0.0.0.0/0` and trusts a PROXY protocol header from any
source, which is safe _only_ because nothing off-host can open that connection.
Publishing on `0.0.0.0` would turn that trust into client address spoofing, from a
change made here. The unit suite asserting `127.0.0.1` is the only place the two
repositories are held together; do not relax it to make something pass.

Setting `container_name` would break `tests/docker/runtime.test.ts`, which
hard-codes the generated `ginnungagap-yggdrasil-1`.

## Claims about validation

Say plainly what was run and what was not. The unit suite checks what the files say;
only the docker suite checks what the services do. What has been done on Kosmos is
recorded in `kosmos.bootstrap/docs/99_CurrentState.md`.
