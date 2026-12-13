/*
 * The parts of `docker compose config --format json` the suites read. Compose emits
 * more; what is not named here is not relied on.
 */

export interface ComposePort {
  host_ip?: string;
  published: string | number;
  target: number;
  protocol?: string;
}

export interface ComposeVolume {
  type: string;
  source?: string;
  target: string;
  read_only?: boolean;
  bind?: { create_host_path?: boolean };
}

export interface ComposeService {
  image: string;
  container_name?: string;
  pull_policy?: string;
  restart?: string;
  user?: string;
  command?: string[];
  entrypoint?: string[];
  environment?: Record<string, string>;
  ports?: ComposePort[];
  volumes?: ComposeVolume[];
  networks?: Record<string, { ipv4_address?: string } | null>;
  extra_hosts?: string[];
  healthcheck?: { test: string[] };
  sysctls?: Record<string, string | number>;
  tmpfs?: string[];
  read_only?: boolean;
  cap_drop?: string[];
  cap_add?: string[];
  security_opt?: string[];
  deploy?: { resources?: { limits?: { cpus?: string; memory?: string } } };
  logging?: { driver?: string; options?: Record<string, string> };
  privileged?: boolean;
  network_mode?: string;
  stop_signal?: string;
}

export interface ComposeProject {
  name: string;
  services: Record<string, ComposeService>;
  networks: Record<string, { name: string; external?: boolean; internal?: boolean }>;
}

/** Parses `docker compose config --format json` output as a project. */
export function parseProject(json: string): ComposeProject {
  return JSON.parse(json) as ComposeProject;
}

/** A service that has to exist, for tests that would otherwise check it at every use. */
export function serviceOf(project: ComposeProject, name: string): ComposeService {
  const service = project.services[name];
  if (!service) throw new Error(`the project has no service ${name}`);
  return service;
}

/** A value the suite relies on, failing with what was missing rather than later with undefined. */
export function required<T>(value: T | null | undefined, what: string): T {
  if (value === undefined || value === null) throw new Error(`${what} is missing`);
  return value;
}
