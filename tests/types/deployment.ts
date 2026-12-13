/*
 * scripts/lib/deployment.mjs with the types the suites rely on, until it is
 * TypeScript itself, and the fixture both suites resolve the template against.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as deployment from "../../scripts/lib/deployment.mjs";

export const screamingSnake = deployment.screamingSnake as (key: string) => string;
export const toComposeEnv = deployment.toComposeEnv as (config: unknown) => Record<string, string>;
export const stripComments = deployment.stripComments as (source: string) => string;
export const referencedVariables = deployment.referencedVariables as (
  composeSource: string
) => Set<string>;

/** The settings of the edge, as config/deployment.json and the fixture hold them. */
export interface EdgeSettings {
  image: string;
  logRetentionDays: number;
  cpuLimit: string;
  memoryLimit: string;
  hostCertRoot: string;
  hostLogRoot: string;
  hostStatusRoot: string;
}

export interface Deployment {
  yggdrasil: EdgeSettings;
}

/** What the runtime suite creates for the template's mounts to find. */
export interface Seed {
  files: string[];
  directories: string[];
}

/** tests/fixtures/deployment.json: a deployment, and the mount sources it needs. */
export function readFixture(repoRoot: string): { seed: Seed; deployment: Deployment } {
  const { seed, ...rest } = JSON.parse(
    readFileSync(join(repoRoot, "tests", "fixtures", "deployment.json"), "utf8")
  ) as Deployment & { seed: Seed };
  return { seed, deployment: rest };
}

/** config/deployment.json. */
export function readRecord(path: string): Deployment {
  return JSON.parse(readFileSync(path, "utf8")) as Deployment;
}
