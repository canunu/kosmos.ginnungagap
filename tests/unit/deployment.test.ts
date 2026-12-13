/*
 * The configuration to environment mapping, tested in isolation.
 *
 * This is the only hand written transform in the repository, so it is the only
 * place a substitution bug can live. Everything else is Compose's own behaviour.
 */

import { describe, it, expect } from "vitest";

import {
  referencedVariables,
  screamingSnake,
  stripComments,
  toComposeEnv
} from "../../scripts/lib/deployment.ts";

describe("screamingSnake", () => {
  it("splits camelCase", () => {
    expect(screamingSnake("logRetentionDays")).toBe("LOG_RETENTION_DAYS");
  });

  it("leaves a single lowercase word alone but for case", () => {
    expect(screamingSnake("image")).toBe("IMAGE");
    expect(screamingSnake("yggdrasil")).toBe("YGGDRASIL");
  });

  it("handles digits without splitting them off", () => {
    expect(screamingSnake("port8443")).toBe("PORT8443");
  });
});

describe("toComposeEnv", () => {
  it("joins the service and the key", () => {
    const env = toComposeEnv({ yggdrasil: { image: "example/x:1", logRetentionDays: 30 } });

    expect(env).toStrictEqual({
      YGGDRASIL_IMAGE: "example/x:1",
      YGGDRASIL_LOG_RETENTION_DAYS: "30"
    });
  });

  it("stringifies numbers, because interpolation is textual", () => {
    const env = toComposeEnv({ svc: { count: 7 } });
    expect(env.SVC_COUNT).toBe("7");
  });

  it("renders an empty value as an empty string so the ${VAR:?} guard fires", () => {
    const env = toComposeEnv({ yggdrasil: { image: "" } });
    expect(env.YGGDRASIL_IMAGE).toBe("");
  });

  it("supports more than one service", () => {
    const env = toComposeEnv({ one: { image: "a" }, two: { image: "b" } });
    expect(Object.keys(env).sort()).toStrictEqual(["ONE_IMAGE", "TWO_IMAGE"]);
  });

  it("rejects nested settings, which cannot be interpolated", () => {
    expect(() => toComposeEnv({ svc: { nested: { a: 1 } } })).toThrow(/scalar/);
  });

  it("rejects a service that is not an object", () => {
    expect(() => toComposeEnv({ svc: "nope" })).toThrow(/object of settings/);
  });

  it("rejects a collision between two settings", () => {
    expect(() => toComposeEnv({ a: { bC: 1, "b-c": 2 } })).toThrow(/collides/);
  });
});

describe("referencedVariables", () => {
  it("finds a bare reference", () => {
    expect([...referencedVariables("image: ${FOO}")]).toStrictEqual(["FOO"]);
  });

  it("finds a reference carrying an error message", () => {
    const found = referencedVariables("image: ${FOO:?set foo somewhere, e.g. a:b}");
    expect([...found]).toStrictEqual(["FOO"]);
  });

  it("finds a reference carrying a default", () => {
    expect([...referencedVariables("x: ${FOO:-bar}")]).toStrictEqual(["FOO"]);
  });

  it("deduplicates", () => {
    expect([...referencedVariables("${FOO} ${FOO}")]).toStrictEqual(["FOO"]);
  });

  it("finds nothing in a file with no interpolation", () => {
    expect(referencedVariables("image: alpine:3\n").size).toBe(0);
  });

  it("ignores a variable mentioned only in a comment", () => {
    // The compose template explains why it does not use ${HOME}. Compose interpolates
    // the parsed model, so a comment can never need a value.
    const source =
      "# Absolute paths rather than ${HOME}, because the account is fixed.\nimage: ${FOO}\n";
    expect([...referencedVariables(source)]).toStrictEqual(["FOO"]);
  });

  it("ignores a trailing comment", () => {
    expect([...referencedVariables("image: ${FOO} # not ${BAR}")]).toStrictEqual(["FOO"]);
  });
});

describe("stripComments", () => {
  it("removes a whole line comment", () => {
    expect(stripComments("# gone\nkept: 1")).toBe("\nkept: 1");
  });

  it("removes a trailing comment", () => {
    expect(stripComments("kept: 1 # gone")).toBe("kept: 1 ");
  });

  it("keeps a hash inside a double quoted scalar", () => {
    expect(stripComments('name: "a#b"')).toBe('name: "a#b"');
  });

  it("keeps a hash inside a single quoted scalar", () => {
    expect(stripComments("name: 'a#b'")).toBe("name: 'a#b'");
  });

  it("keeps a hash that is not preceded by whitespace", () => {
    // YAML only starts a comment at a # that begins a line or follows a space.
    expect(stripComments("tag: sha#abc")).toBe("tag: sha#abc");
  });
});
