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

## Committing and merging

The commit message rules and how changes reach `main` are in `README.md`'s
Conventions section — read them there, not here. Pass a multi-paragraph message
on stdin (`git commit -F -` with a quoted heredoc) so the wrapping survives, and
do not reach for `--no-verify` — it also switches off the commit message hook.
Note what a merge costs: a merge to `main` redeploys the edge when the
deployment record or template changes, so merge only when the change is meant
to be live.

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

**The loopback binding must not move.** Why the `127.0.0.1` publication is load
bearing — and what breaks across `kosmos.yggdrasil` if it does — is in
`README.md`'s "What is tested, and where". Do not relax the assertion to make a
test pass, and treat any change to the published address as a security change
across both repositories.

The container name is explicit (`ginnungagap-yggdrasil`, set in
`compose.template.yaml`) and `tests/docker/runtime.test.ts` asserts it. Because
the suite renders the same template, its container takes that production name:
never run `test:docker` against the production daemon — `-p` still isolates its
networks and volumes, but not the container name.

## Claims about validation

Say plainly what was run and what was not. The unit suite checks what the files say;
only the docker suite checks what the services do. What has been done on Kosmos is
recorded in `kosmos.bootstrap/docs/99_CurrentState.md`.
