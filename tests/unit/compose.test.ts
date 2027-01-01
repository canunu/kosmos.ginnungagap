/*
 * Invariants of the built project.
 *
 * These run against `docker compose config`, which is a client side operation,
 * so the whole suite works with Docker Desktop stopped and is fast enough for a
 * commit hook.
 *
 * The assertions are not style checks. Most of them encode a property something
 * else on the platform depends on, and the loopback binding is the sharpest
 * example: kosmos.yggdrasil's nginx sets `set_real_ip_from 0.0.0.0/0` and trusts
 * the PROXY protocol header from any source, which is safe only because nothing
 * off-host can open that connection. Publishing on 0.0.0.0 would turn that trust
 * into a client address spoofing vulnerability, silently, in a different
 * repository. This file is the only place that link is enforced.
 */

import { describe, it, beforeAll, expect } from "vitest";
import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { toComposeEnv } from "../../scripts/lib/deployment.ts";
import { readFixture, readRecord } from "../types/fixture.ts";
import { parseProject, required, serviceOf } from "../types/compose.ts";
import type { ComposeProject, ComposeService, ComposeVolume } from "../types/compose.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const composePath = join(repoRoot, "compose.template.yaml");
const recordPath = join(repoRoot, "config", "deployment.json");

/*
 * Stand-in values throughout, so the suite tests the project's shape rather than
 * whatever Kosmos is configured with today. The image and host roots are stand-ins
 * for that reason.
 *
 * What the committed record actually says is asserted separately, at the bottom,
 * because these stand-ins never read it.
 */
const { deployment: FIXTURE } = readFixture(repoRoot);

const PROBE_IMAGE = "probe.invalid/yggdrasil:0000000";

/*
 * The fixture holds the roots as names; each suite supplies the base. This one is
 * never on the filesystem, so the base is fictional and only has to be absolute:
 * Compose resolves a relative host path against the project directory, which would
 * put every mount inside the checkout. The runtime suite joins the same names onto
 * a directory it creates instead.
 */
const PROBE_BASE = "/probe";
const CERT_ROOT = join(PROBE_BASE, FIXTURE.yggdrasil.hostCertRoot);
const STATUS_ROOT = join(PROBE_BASE, FIXTURE.yggdrasil.hostStatusRoot);

const CERT_MOUNTS = [
  "/etc/ssl/yggdrasil/canunu.me.fullchain.pem",
  "/etc/ssl/yggdrasil/canunu.me.key",
  "/etc/ssl/kosmos/kosmos-local-ca.crt"
];
const STATUS_MOUNT = "/var/lib/yggdrasil/status";

/** Resolve the project the way the build does, with an overridable environment. */
function composeConfig(overrides: Record<string, string> = {}): SpawnSyncReturns<string> {
  const base = toComposeEnv(FIXTURE);

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...base,
    YGGDRASIL_IMAGE: PROBE_IMAGE,
    YGGDRASIL_HOST_CERT_ROOT: CERT_ROOT,
    YGGDRASIL_HOST_STATUS_ROOT: STATUS_ROOT,
    ...overrides
  };
  return spawnSync(
    "docker",
    ["compose", "--env-file", "/dev/null", "-f", composePath, "config", "--format", "json"],
    {
      cwd: repoRoot,
      env,
      encoding: "utf8"
    }
  );
}

let project: ComposeProject;
let service: ComposeService;

const ports = (): NonNullable<ComposeService["ports"]> =>
  required(service.ports, "yggdrasil's ports");
const volumes = (): ComposeVolume[] => required(service.volumes, "yggdrasil's volumes");
const binds = (): ComposeVolume[] => volumes().filter((v) => v.type === "bind");
const mountOn = (target: string): ComposeVolume | undefined =>
  volumes().find((v) => v.target === target);

beforeAll(() => {
  const result = composeConfig();

  if (result.error) {
    expect.unreachable(
      `could not run docker: ${result.error.message}\n` +
        "The Docker CLI is required for these tests. The daemon is not: `docker compose config` is client side."
    );
  }

  expect(result.status, `docker compose config failed:\n${result.stderr}`).toBe(0);

  project = parseProject(result.stdout);
  service = serviceOf(project, "yggdrasil");
});

describe("project identity", () => {
  it("is named ginnungagap", () => {
    expect(project.name).toBe("ginnungagap");
  });

  it("names the container explicitly, project and component both visible", () => {
    // The generated ordinal named a multiplicity that cannot exist and made
    // docker commands depend on a generated index; the explicit name keeps the
    // project prefix and the component visible (see 02_Conventions.md).
    expect(service.container_name).toBe("ginnungagap-yggdrasil");
  });

  it("holds the edge, and not the registry", () => {
    // The registry has a project of its own, in kosmos.draupnir. It sits below
    // this one rather than beside the edge: the cluster pulls from it too, and it
    // must be running before anything here starts, which cannot be expressed in a
    // single project because Compose resolves every image before creating any
    // container.
    expect(Object.keys(project.services)).toStrictEqual(["yggdrasil"]);
  });

  it("names its network ginnungagap rather than leaving it as _default", () => {
    expect(Object.keys(project.networks).sort()).toStrictEqual(["bifrost", "ginnungagap"]);
    expect(project.networks.ginnungagap?.name).toBe("ginnungagap");
  });

  it("joins bifrost, which atlas makes, at the address heimdall trusts", () => {
    expect(project.networks.bifrost?.name).toBe("bifrost");
    expect(project.networks.bifrost?.external).toBe(true);
    expect(service.networks?.bifrost?.ipv4_address).toBe("10.88.0.2");
  });
});

describe("logging", () => {
  it("names every line by the container, so the log reader can name it", () => {
    // muninn-logs takes service.name from the tag the logging driver writes; a
    // line without one reaches it with no attrs.tag and its move operator fails
    // on the line.
    expect(service.logging?.driver).toBe("json-file");
    expect(service.logging?.options?.tag).toBe("{{.Name}}");
    expect(service.logging?.options?.["max-size"]).toBe("50m");
    expect(service.logging?.options?.["max-file"]).toBe("3");
  });
});

describe("exposure", () => {
  it("publishes exactly one port", () => {
    expect(ports().length).toBe(1);
  });

  it("binds the published port to loopback only", () => {
    // If this fails, read the file header before changing the test.
    expect(ports()[0]?.host_ip).toBe("127.0.0.1");
    expect(ports()[0]?.target).toBe(8443);
    expect(String(ports()[0]?.published)).toBe("8443");
  });

  it("never publishes on a wildcard address, in any service", () => {
    // Across every service rather than the edge alone, so a service added later
    // inherits the rule instead of escaping it. The edge's own reason is in the
    // file header: hermes is the only way in, and it is the only thing that sees
    // a real client address.
    for (const [name, declared] of Object.entries(project.services)) {
      for (const port of declared.ports ?? []) {
        expect(port.host_ip, `${name} publishes ${port.target} with no host_ip`).toBeTruthy();
        expect(port.host_ip, `${name} publishes ${port.target} on a wildcard`).not.toBe("0.0.0.0");
        expect(port.host_ip, `${name} publishes ${port.target} on a wildcard`).not.toBe("::");
      }
    }
  });

  it("never publishes the status listener", () => {
    for (const port of ports()) {
      expect(port.target, "8081 reports the running build version and must stay internal").not.toBe(
        8081
      );
    }
  });

  it("never publishes port 80, which hermes answers and never forwards", () => {
    for (const port of ports()) {
      expect(port.target).not.toBe(80);
    }
  });
});

describe("secrets", () => {
  it("carries no credential anywhere in the resolved project", () => {
    // Nothing here needs a credential today, and that is the point: this artifact
    // is built on a development machine, has its inputs committed by way of
    // config/deployment.json, and is copied to Kosmos. Anything secret that
    // reached it would be secret in three places at once.
    const rendered = JSON.stringify(project);
    expect(rendered).not.toMatch(/password=/i);
    expect(rendered).not.toMatch(/username=/i);
  });
});

describe("hardening", () => {
  it("runs with a read only root filesystem", () => {
    expect(service.read_only).toBe(true);
  });

  it("drops all capabilities and adds none back", () => {
    expect(service.cap_drop).toStrictEqual(["ALL"]);
    expect(service.cap_add ?? []).toStrictEqual([]);
  });

  it("forbids privilege escalation", () => {
    expect(service.security_opt ?? []).toContain("no-new-privileges:true");
  });

  it("is not privileged and does not use host networking", () => {
    expect(service.privileged).not.toBe(true);
    expect(service.network_mode).not.toBe("host");
  });

  it("gives nginx a tmpfs for its pid file and temp paths", () => {
    const tmp = volumes().find((v) => v.type === "tmpfs" && v.target === "/tmp");
    expect(tmp, "a read only root filesystem needs /tmp writable").toBeTruthy();
  });
});

describe("mounts", () => {
  it("mounts exactly the expected targets", () => {
    const targets = volumes()
      .map((v) => v.target)
      .sort();
    expect(targets).toStrictEqual([...CERT_MOUNTS, STATUS_MOUNT, "/tmp"].sort());
  });

  it("mounts the status directory read only, and refuses to create it", () => {
    // atlas writes the file; the edge only ever reads it.
    const mount = mountOn(STATUS_MOUNT);
    expect(mount, `${STATUS_MOUNT} is not mounted`).toBeTruthy();
    expect(mount?.read_only).toBe(true);
    expect(mount?.bind?.create_host_path).toBe(false);
    expect(mount?.source).toBe(STATUS_ROOT);
  });

  it("mounts every certificate read only", () => {
    for (const target of CERT_MOUNTS) {
      const mount = mountOn(target);
      expect(mount, `${target} is not mounted`).toBeTruthy();
      expect(mount?.read_only, `${target} must be read only`).toBe(true);
    }
  });

  it("refuses to create a missing certificate source", () => {
    // Without this Docker invents a directory in place of a missing source and the
    // container starts anyway, which nginx reports as a certificate it cannot read.
    // This is what stops a reverted mount block restoring that quietly.
    for (const target of CERT_MOUNTS) {
      const mount = mountOn(target);
      expect(
        mount?.bind?.create_host_path,
        `${target} must not have its host path created for it`
      ).toBe(false);
    }
  });

  it("only mounts from the two configured host roots", () => {
    const allowed = [`${CERT_ROOT}/`, STATUS_ROOT];
    for (const mount of binds()) {
      const source = mount.source ?? "";
      expect(
        allowed.some((prefix) => source.startsWith(prefix)),
        `unexpected bind mount source: ${source}`
      ).toBe(true);
    }
  });
});

describe("deployment discipline", () => {
  it("pulls only when the image is absent", () => {
    // This is what lets the first bootstrap use the locally built image without
    // contacting draupnir, and is safe only because tags are immutable.
    expect(service.pull_policy).toBe("missing");
  });

  it("pins an explicit tag rather than latest", () => {
    expect(service.image, "the image reference carries no tag").toMatch(/:[^:/]+$/);
    expect(service.image).not.toMatch(/:latest$/);
  });

  it("leaves the initial start to atlas, in every service", () => {
    // atlas is the sole start authority for this project: it checks the resources a
    // service depends on before the `up`, and readiness after it. `always` and
    // `unless-stopped` both have the daemon start the container when the daemon
    // starts, which on this host is every login, so a container could reach the
    // network having been through neither check. Asserted across every service
    // rather than yggdrasil alone, so a service added later inherits the rule
    // instead of escaping it.
    for (const [name, declared] of Object.entries(project.services)) {
      const policy = declared.restart;
      expect(policy, `${name} declares no restart policy`).toBeTruthy();
      expect(
        policy ?? "",
        `${name} declares restart: ${policy ?? "none"}. Only on-failure leaves the first start to atlas`
      ).toMatch(/^on-failure/);
    }
  });

  it("stops nginx gracefully", () => {
    // SIGTERM is nginx's fast shutdown and drops connections mid-deploy.
    expect(service.stop_signal).toBe("SIGQUIT");
  });

  it("checks health against the status listener, which is never published", () => {
    // The deploy waits for healthy, and the image cannot define its own check.
    expect(required(service.healthcheck, "yggdrasil's health check").test).toStrictEqual([
      "CMD",
      "wget",
      "-q",
      "-O",
      "/dev/null",
      "http://127.0.0.1:8081/health"
    ]);
  });
});

describe("the unset image guard", () => {
  it("refuses to resolve when the image is empty", () => {
    const result = composeConfig({ YGGDRASIL_IMAGE: "" });
    expect(result.status, "an empty image must not produce a usable project").not.toBe(0);
  });

  it("names the setting to change", () => {
    const result = composeConfig({ YGGDRASIL_IMAGE: "" });
    expect(result.stderr).toMatch(/config\/deployment\.json/);
  });
});

describe("the committed deployment record", () => {
  /*
   * The suite above resolves the template against stand-in values, so nothing there
   * looks at what Kosmos is actually configured with. The record is checked on its
   * own terms here, and only for properties that are wrong at any value rather than
   * for the values themselves. Re-pathing a deployment must not fail these.
   */
  const record = readRecord(recordPath).yggdrasil;

  for (const key of ["hostCertRoot", "hostStatusRoot"] as const) {
    it(`states ${key} as an absolute path`, () => {
      // The built artifact is read by Docker on Kosmos with no shell and no working
      // directory to be relative to, and the template deliberately does not use
      // ${HOME}, so a relative value here would resolve against whatever ran the
      // build rather than against the account that runs the container.
      expect(record[key], `${key} is ${record[key]}`).toMatch(/^\//);
      expect(record[key], `${key} has a trailing slash: ${record[key]}`).not.toMatch(/\/$/);
    });
  }
});
