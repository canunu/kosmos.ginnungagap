/*
 * What the daemon actually did, as opposed to what Compose said.
 *
 * The unit suite asserts the resolved project. This one asserts that Docker
 * applied it, which is a different claim: a setting can be accepted by Compose,
 * emitted in `config`, and still not take effect the way it reads.
 *
 * `docker compose create` rather than `up`, so nothing has to start. The
 * container is built and inspected and never run, which means no working image
 * is required and the suite finishes in seconds. A stand-in image is used for
 * the same reason: the subject here is this project's runtime contract, not
 * yggdrasil, whose own image is covered by the docker suite in kosmos.yggdrasil.
 *
 * A separate project name is used throughout so that running this can never
 * disturb a real ginnungagap on the same machine.
 */

import { describe, it, beforeAll, afterAll, beforeEach, expect } from "vitest";
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { toComposeEnv } from "../../scripts/lib/deployment.ts";
import { readFixture } from "../types/fixture.ts";
import { required } from "../types/compose.ts";

/** The parts of `docker inspect` the suite reads. */
interface HostConfig {
  Binds?: string[] | null;
  Mounts?: { Type: string; Source?: string; Target: string; ReadOnly?: boolean }[] | null;
  Tmpfs?: Record<string, string> | null;
  ReadonlyRootfs: boolean;
  CapDrop: string[] | null;
  CapAdd: string[] | null;
  SecurityOpt: string[] | null;
  PortBindings: Record<string, { HostIp: string; HostPort: string }[] | null>;
  Privileged: boolean;
  Memory: number;
  NanoCpus: number;
}

interface Inspected {
  HostConfig: HostConfig;
  Mounts?: { Type: string; Source?: string; Destination: string; RW?: boolean }[] | null;
  NetworkSettings: { Networks: Record<string, { IPAMConfig?: { IPv4Address?: string } | null }> };
}

/** A mount, wherever Docker recorded it. */
interface Mount {
  type: string;
  source: string;
  destination: string;
  readOnly: boolean;
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const composePath = join(repoRoot, "compose.template.yaml");

const PROJECT = "ginnungagap-test";
const CONTAINER = `${PROJECT}-yggdrasil-1`;

/*
 * The deployment this suite resolves the template against, and the names of what has
 * to exist for it. Both come from the fixture rather than from config/deployment.json,
 * so the suite tests the project rather than what Kosmos is configured with.
 *
 * The mounts declare `create_host_path: false`, so a source that does not exist stops
 * `docker compose create` with the path named. That is the point of the setting and it
 * means this suite has to provide the sources: three files and one directory, under a
 * directory it creates and removes. A file for a file mount and a directory for a
 * directory mount, because mounting one onto the other is a different failure.
 *
 * A mount added to the template and not to `seed` fails `create` naming the path,
 * which is a louder guard than an assertion would be.
 */
const { seed: SEED, deployment: FIXTURE } = readFixture(repoRoot);

// The stand-in image, from draupnir's mirror. On a machine on the LAN,
// KOSMOS_REGISTRY names the registry as that machine reaches it,
// oci.canunu.me.
const REGISTRY = process.env.KOSMOS_REGISTRY ?? "oci.amalthea.hades.kosmos.internal:5000";
FIXTURE.yggdrasil.image = `${REGISTRY}/mirror/docker.io/library/${FIXTURE.yggdrasil.image}`;

const CERT_TARGETS = [
  "/etc/ssl/yggdrasil/canunu.me.fullchain.pem",
  "/etc/ssl/yggdrasil/canunu.me.key",
  "/etc/ssl/kosmos/kosmos-local-ca.crt"
];
const LOG_TARGET = "/var/log/yggdrasil";
const STATUS_TARGET = "/var/lib/yggdrasil/status";

/*
 * What the daemon should record for the limits the fixture asks for.
 *
 * Compose canonicalises both, so these are not the values written in the fixture:
 * `cpus` becomes NanoCpus and `1g` becomes a byte count. That translation is part of
 * what is being asserted, which is why they are computed here rather than read.
 */
const EXPECTED_NANO_CPUS = 2_000_000_000;
const EXPECTED_MEMORY_BYTES = 1_073_741_824;

/*
 * The directory the seeded mount sources live under, created before the container and
 * removed after it. `mkdtemp` rather than a fixed path so two runs cannot collide and
 * so nothing outside it is ever written to.
 */
let hostRoot: string | undefined;

/** Create every source the template mounts, as the kind of thing it mounts. */
function seedMountSources(root: string): void {
  for (const relative of SEED.directories) {
    mkdirSync(join(root, relative), { recursive: true });
  }
  for (const relative of SEED.files) {
    const path = join(root, relative);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "");
  }
}

function compose(args: string[]): SpawnSyncReturns<string> {
  const configured = toComposeEnv(FIXTURE);
  const root = required(hostRoot, "the suite's host root");

  return spawnSync(
    "docker",
    ["compose", "--env-file", "/dev/null", "-f", composePath, "-p", PROJECT, ...args],
    {
      cwd: repoRoot,
      encoding: "utf8",
      env: {
        ...process.env,
        ...configured,
        // The fixture holds the roots as names. Absolute here, joined onto the
        // directory this suite owns, because Compose resolves a relative host path
        // against the project directory.
        YGGDRASIL_HOST_CERT_ROOT: join(root, FIXTURE.yggdrasil.hostCertRoot),
        YGGDRASIL_HOST_LOG_ROOT: join(root, FIXTURE.yggdrasil.hostLogRoot),
        YGGDRASIL_HOST_STATUS_ROOT: join(root, FIXTURE.yggdrasil.hostStatusRoot)
      }
    }
  );
}

/**
 * Whether the daemon can be reached, and why not when it cannot.
 *
 * "Not running" and "not reachable" are different problems and a failed `docker
 * info` covers both: a socket the current user cannot open reports permission
 * denied, not a stopped daemon. Reporting the daemon as down in that case sends
 * you to look at Docker Desktop instead of at the socket.
 */
function daemonStatus(): { reachable: true } | { reachable: false; reason: string } {
  const result = spawnSync("docker", ["info"], { encoding: "utf8" });

  if (result.error)
    return { reachable: false, reason: `could not run docker: ${result.error.message}` };
  if (result.status === 0) return { reachable: true };

  const stderr = result.stderr.trim().split("\n").pop() ?? "";
  return { reachable: false, reason: stderr || "docker info failed" };
}

/**
 * Every mount, from wherever Docker happens to have recorded it.
 *
 * Docker reports mounts in more than one place, and which place depends on how
 * they were requested rather than on what they are. Compose emits bind mounts as
 * `HostConfig.Binds` strings and non-bind mounts as `HostConfig.Mounts` specs,
 * while the top level `Mounts` array is the effective view and names its fields
 * differently again: `Destination` rather than `Target`, and `RW` rather than
 * `ReadOnly`.
 *
 * Normalising all three is not defensive clutter. A test that understands only
 * one placement passes or fails according to the Docker version rather than
 * according to the project, which is the opposite of what it is for.
 */
function mountsOf(inspected: Inspected): Mount[] {
  const hostConfig = inspected.HostConfig;
  const mounts: Mount[] = [];

  for (const bind of hostConfig.Binds ?? []) {
    const [source = "", destination = "", mode = ""] = bind.split(":");
    mounts.push({
      type: "bind",
      source,
      destination,
      readOnly: mode.split(",").includes("ro")
    });
  }

  for (const spec of hostConfig.Mounts ?? []) {
    mounts.push({
      type: spec.Type,
      source: spec.Source ?? "",
      destination: spec.Target,
      readOnly: spec.ReadOnly === true
    });
  }

  for (const [target] of Object.entries(hostConfig.Tmpfs ?? {})) {
    mounts.push({ type: "tmpfs", source: "", destination: target, readOnly: false });
  }

  for (const effective of inspected.Mounts ?? []) {
    if (mounts.some((mount) => mount.destination === effective.Destination)) continue;
    mounts.push({
      type: effective.Type,
      source: effective.Source ?? "",
      destination: effective.Destination,
      readOnly: effective.RW === false
    });
  }

  return mounts;
}

const status = daemonStatus();
let inspected: Inspected;
let hostConfig: HostConfig;
let mounts: Mount[];
let madeBifrost = false;

// bifrost is external, as atlas makes it on Kosmos, so the suite makes it here, with
// the subnet the edge's fixed address needs. Two jobs may share a daemon on a runner,
// so one that finds it already made, or loses the race to make it, uses it as it is;
// and it is removed afterwards only by the run that made it, and only if nothing else
// is on it.
const BIFROST_SUBNET = "10.88.0.0/28";

function ensureBifrost(): void {
  if (spawnSync("docker", ["network", "inspect", "bifrost"]).status === 0) return;
  const made = spawnSync(
    "docker",
    ["network", "create", "--driver", "bridge", "--subnet", BIFROST_SUBNET, "bifrost"],
    { encoding: "utf8" }
  );
  if (made.status === 0) {
    madeBifrost = true;
    return;
  }
  expect(
    spawnSync("docker", ["network", "inspect", "bifrost"]).status,
    `could not make the network bifrost:\n${made.stderr}`
  ).toBe(0);
}

beforeAll(() => {
  if (!status.reachable) return;

  hostRoot = mkdtempSync(join(tmpdir(), "ginnungagap-runtime-"));
  seedMountSources(hostRoot);
  ensureBifrost();

  const created = compose(["create", "--quiet-pull"]);
  expect(created.status, `docker compose create failed:\n${created.stderr}`).toBe(0);

  const result = spawnSync("docker", ["inspect", CONTAINER], { encoding: "utf8" });
  expect(result.status, `docker inspect failed:\n${result.stderr}`).toBe(0);

  inspected = required((JSON.parse(result.stdout) as Inspected[])[0], `${CONTAINER}'s inspection`);
  hostConfig = inspected.HostConfig;
  mounts = mountsOf(inspected);
});

afterAll(() => {
  if (!status.reachable) return;
  compose(["down", "--remove-orphans"]);
  // Refused while anything is on it, which leaves it to whoever is.
  if (madeBifrost) spawnSync("docker", ["network", "rm", "bifrost"]);
  if (hostRoot) rmSync(hostRoot, { recursive: true, force: true });
});

describe("what the daemon applied", () => {
  // Skipped, saying why, when the daemon cannot be reached.
  beforeEach((context) => {
    if (!status.reachable) context.skip(`cannot reach the Docker daemon: ${status.reason}`);
  });

  it("put the edge on bifrost at the address heimdall trusts", () => {
    const bifrost = inspected.NetworkSettings.Networks.bifrost;
    expect(bifrost, "the container is not on bifrost").toBeTruthy();
    expect(bifrost?.IPAMConfig?.IPv4Address).toBe("10.88.0.2");
  });

  it("made the root filesystem read only", () => {
    expect(hostConfig.ReadonlyRootfs).toBe(true);
  });

  it("dropped all capabilities", () => {
    expect(hostConfig.CapDrop).toStrictEqual(["ALL"]);
    expect(hostConfig.CapAdd ?? []).toStrictEqual([]);
  });

  it("forbade privilege escalation", () => {
    const opts = hostConfig.SecurityOpt ?? [];
    expect(
      opts.some((opt) => opt.includes("no-new-privileges")),
      `SecurityOpt was ${JSON.stringify(opts)}`
    ).toBeTruthy();
  });

  it("bound the published port to loopback and nothing else", () => {
    const bindings = hostConfig.PortBindings["8443/tcp"] ?? [];
    expect(bindings.length).toBe(1);
    expect(bindings[0]?.HostIp).toBe("127.0.0.1");
    expect(bindings[0]?.HostPort).toBe("8443");
  });

  it("published no other port", () => {
    expect(Object.keys(hostConfig.PortBindings)).toStrictEqual(["8443/tcp"]);
  });

  it("gave the container a tmpfs on /tmp", () => {
    const tmp = mounts.find((mount) => mount.destination === "/tmp");
    expect(tmp, `no mount on /tmp; mounts were ${JSON.stringify(mounts)}`).toBeTruthy();
    expect(tmp?.type).toBe("tmpfs");
  });

  it("mounted every certificate read only", () => {
    for (const target of CERT_TARGETS) {
      const mount = mounts.find((candidate) => candidate.destination === target);
      expect(mount, `${target} is not mounted; mounts were ${JSON.stringify(mounts)}`).toBeTruthy();
      expect(mount?.readOnly, `${target} was mounted writable`).toBe(true);
    }
  });

  it("mounted the log directory writable", () => {
    const log = mounts.find((mount) => mount.destination === LOG_TARGET);
    expect(log, `${LOG_TARGET} is not mounted; mounts were ${JSON.stringify(mounts)}`).toBeTruthy();
    expect(log?.readOnly).toBe(false);
  });

  it("mounted the status directory read only", () => {
    const status = mounts.find((mount) => mount.destination === STATUS_TARGET);
    expect(
      status,
      `${STATUS_TARGET} is not mounted; mounts were ${JSON.stringify(mounts)}`
    ).toBeTruthy();
    expect(status?.readOnly).toBe(true);
  });

  it("mounted nothing unexpected", () => {
    const destinations = mounts.map((mount) => mount.destination).sort();
    expect(destinations).toStrictEqual([...CERT_TARGETS, LOG_TARGET, STATUS_TARGET, "/tmp"].sort());
  });

  it("is not privileged", () => {
    expect(hostConfig.Privileged).toBe(false);
  });

  /*
   * These two are the reason this suite is worth having, in miniature.
   *
   * `deploy:` was Swarm-only under Compose v1 and is silently ignored there,
   * which makes a resource limit the textbook case of a setting that Compose
   * accepts, emits in `config`, and does not apply. Asserting it against the
   * daemon is the only way to know which of those two worlds the installed
   * Compose is in.
   */
  it("applied the memory limit", () => {
    expect(hostConfig.Memory).toBe(EXPECTED_MEMORY_BYTES);
  });

  it("applied the CPU limit", () => {
    expect(hostConfig.NanoCpus).toBe(EXPECTED_NANO_CPUS);
  });
});
