/**
 * Which CI jobs a change needs (scripts/ci-plan.mjs), and that ci.yml is wired to the plan: a job
 * missing from `CI result`'s needs would go unchecked, a plan key missing from the workflow would
 * run nothing or everything.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { NEEDS, plan, readWorkspaces } from "../../../scripts/ci-plan.mjs";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const WORKFLOW = readFileSync(join(ROOT, ".github/workflows/ci.yml"), "utf8");
const workspaces = readWorkspaces(ROOT);

const pr = (...files: string[]) => plan({ event: "pull_request", files, workspaces });
const allTrue = (entries: Record<string, boolean>) => Object.values(entries).every(Boolean);
const running = (result: ReturnType<typeof plan>) =>
  Object.entries(result).flatMap(([key, value]) =>
    typeof value === "boolean"
      ? value
        ? [key]
        : []
      : Array.isArray(value) || typeof value === "string"
        ? []
        : Object.entries(value)
            .filter(([, run]) => run)
            .map(([entry]) => `${key}.${entry}`),
  );

describe("the CI plan", () => {
  it("runs everything, on both Node versions, for pushes and manual runs", () => {
    for (const event of ["push", "workflow_dispatch"]) {
      const result = plan({ event, files: null, workspaces });
      expect(result.checks_node).toEqual([22, 24]);
      expect(result.browser_python && result.portal_builder && result.auth_gates).toBe(true);
      expect(allTrue(result.browser_gates) && allTrue(result.security)).toBe(true);
    }
  });

  it("runs everything on a pull request whose changes are unknown, on the newest Node only", () => {
    const result = plan({ event: "pull_request", files: null, workspaces });
    expect(result.checks_node).toEqual([24]);
    expect(allTrue(result.browser_gates) && allTrue(result.security)).toBe(true);
    expect(result.reason).toMatch(/unknown/);
  });

  it("runs everything when the dependency tree, the workflow or its scripts change", () => {
    for (const file of [
      "package-lock.json",
      "package.json",
      ".github/workflows/ci.yml",
      "scripts/audit-gate.mjs",
    ]) {
      const result = pr(file);
      expect(result.portal_builder && result.browser_python, file).toBe(true);
      expect(allTrue(result.browser_gates) && allTrue(result.security), file).toBe(true);
    }
  });

  it("runs only the baseline for documentation", () => {
    expect(running(pr("docs/architecture.md", "README.md"))).toEqual(["security.gitleaks"]);
  });

  it("runs a package's own gates and those of everything that depends on it", () => {
    // The data panel: its browser suite, the JupyterLab smoke test, and portal-builder, which
    // bundles it - but none of the auth, databrowser or dataset-tree gates.
    expect(running(pr("packages/jupyterlite-freva-data/src/index.ts"))).toEqual([
      "browser_python",
      "jupyterlab_smoke",
      "portal_builder",
      "security.javascript-typescript",
      "security.gitleaks",
      "security.container",
    ]);
    // The inspector reaches the databrowser and the data panel through their dependencies.
    const inspector = pr("packages/data-inspector/src/element.ts");
    expect(inspector.browser_gates).toEqual({
      auth: false,
      databrowser: true,
      "dataset-tree": false,
    });
    expect(inspector.browser_python && inspector.jupyterlab_smoke).toBe(true);
    expect(inspector.auth_gates || inspector.browser_python_package).toBe(false);
    // The auth client: its own gates, and ClimateClaw's suites that use it.
    const auth = pr("packages/ts-oidc-auth-client/src/client.ts");
    expect(auth.auth_gates && auth.browser_gates.auth && auth.jupyterlab_smoke).toBe(true);
    expect(auth.browser_gates.databrowser || auth.browser_python_package).toBe(false);
  });

  it("audits dependencies when a manifest changes, and only then", () => {
    const manifest = pr("packages/dataset-tree/package.json");
    expect(manifest.security["npm-audit"] && manifest.security["dependency-review"]).toBe(true);
    const source = pr("packages/dataset-tree/src/tree.ts");
    expect(source.security["npm-audit"] || source.security["dependency-review"]).toBe(false);
  });

  it("scans each language, the workflows and the image where they change", () => {
    expect(pr("tools/portal-rst-renderer/render.py").security.python).toBe(true);
    expect(pr("tools/portal-rst-renderer/render.py").portal_builder).toBe(true);
    expect(pr(".github/workflows/docs.yml").security).toMatchObject({
      actions: true,
      zizmor: true,
    });
    expect(pr("container/portal-builder/Containerfile").security.container).toBe(true);
    expect(pr("examples/minimal-portal/portal.yaml").portal_builder).toBe(true);
  });
});

describe("the workspaces the plan reads", () => {
  it("are the packages, with the dependencies between them", () => {
    const portal = workspaces.find((w) => w.name === "@freva-org/portal-builder");
    expect(portal?.deps).toContain("@freva-org/jupyterlite-freva-data");
    expect(workspaces.find((w) => w.name === "@freva-org/data-inspector")?.dir).toBe(
      "packages/data-inspector",
    );
  });

  it("include every workspace the plan names, so a rename cannot silently skip a job", () => {
    const names = new Set(workspaces.map((w) => w.name));
    const named = [
      NEEDS.auth_gates,
      NEEDS.browser_python,
      NEEDS.jupyterlab_smoke,
      NEEDS.browser_python_package,
      NEEDS.portal_builder,
      ...Object.values(NEEDS.browser_gates),
      ...Object.values(NEEDS.security),
    ].flatMap((need) => need.workspaces ?? []);
    for (const name of named) expect(names.has(name), name).toBe(true);
  });
});

describe("ci.yml and the plan", () => {
  const jobs = [...WORKFLOW.matchAll(/^ {2}([a-z][a-z-]*):\n/gm)]
    .map((m) => m[1]!)
    .filter((name) => !["push", "pull_request", "workflow_dispatch"].includes(name));
  const job = (name: string) => {
    const start = WORKFLOW.indexOf(`\n  ${name}:\n`);
    const rest = WORKFLOW.slice(start + 1);
    const next = rest.slice(3).search(/\n {2}[a-z][a-z-]*:\n/);
    return next === -1 ? rest : rest.slice(0, next + 4);
  };

  it("checks every job in `CI result`, which runs whatever happened before it", () => {
    const result = job("result");
    expect(result).toMatch(/name: CI result/);
    expect(result).toMatch(/if: always\(\)/);
    for (const name of jobs.filter((n) => n !== "result")) {
      expect(result, name).toMatch(new RegExp(`- ${name}\\n`));
    }
  });

  it("hands every part of the plan to the jobs", () => {
    const outputs = job("changes");
    const keys = Object.keys(plan({ event: "push", files: null, workspaces })).filter(
      (key) => key !== "reason",
    );
    for (const key of keys) {
      expect(outputs, key).toContain(`${key}: \${{ steps.plan.outputs.${key} }}`);
    }
  });

  it("knows every matrix entry the plan can skip", () => {
    const gates = [...job("browser-gates").matchAll(/- name: ([a-z-]+)\n\s+dir:/g)].map(
      (m) => m[1],
    );
    expect(gates.sort()).toEqual(Object.keys(NEEDS.browser_gates).sort());
    const security = job("security");
    const keys = [
      ...[...security.matchAll(/- id: ([a-z-]+)\n(?!\s+check: CodeQL)/g)].map((m) => m[1]),
      ...[...security.matchAll(/language: ([a-z-]+)\n/g)].map((m) => m[1]),
    ];
    expect(new Set(keys)).toEqual(new Set(Object.keys(NEEDS.security)));
  });
});
