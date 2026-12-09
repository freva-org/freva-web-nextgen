#!/usr/bin/env node
// Which CI jobs a change needs.
//
// A pull request runs the jobs that test what it touches: the workspaces it changes, and every
// workspace that depends on one of them (from the packages' own package.json, so the graph stays
// right as dependencies change). Pushes to main and manual runs run everything: the release gate
// (require-ci-success.mjs) publishes a commit only after a complete CI run on it.
//
// Anything that cannot be worked out - no merge commit, git failing - runs everything too: a
// wasted run is cheap, a skipped gate is not.
//
//   node scripts/ci-plan.mjs     (in CI: writes the plan to $GITHUB_OUTPUT and the job summary)
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const AUTH = "@freva-org/ts-oidc-auth-client";
const BROWSER_PYTHON = "@freva-org/browser-python";
const KERNEL = "@freva-org/jupyterlite-freva-kernel";
const CLIMATECLAW = "@freva-org/jupyterlite-climateclaw";
const DATA_PANEL = "@freva-org/jupyterlite-freva-data";
const PORTAL = "@freva-org/portal-builder";
const STAC = "@freva-org/stac-browser";

/** A change to one of these can affect every job: the dependency tree, the workflow, its scripts. */
export const EVERYTHING = [
  /^package-lock\.json$/,
  /^package\.json$/,
  /^\.github\/workflows\/ci\.yml$/,
  /^scripts\//,
];

const CODEQL_CONFIG = /^\.github\/codeql\//;
const MANIFEST = /(^|\/)package\.json$/;

/**
 * What each job, or each entry of a matrix job, tests: workspaces (a change to one of them or to
 * anything they depend on runs it) and paths outside the workspaces.
 */
export const NEEDS = {
  auth_gates: { workspaces: [AUTH] },
  browser_gates: {
    auth: { workspaces: [AUTH] },
    databrowser: { workspaces: ["@freva-org/databrowser"] },
    "dataset-tree": { workspaces: ["@freva-org/dataset-tree"] },
  },
  browser_python: { workspaces: [BROWSER_PYTHON, KERNEL, CLIMATECLAW, DATA_PANEL] },
  jupyterlab_smoke: { workspaces: [CLIMATECLAW, DATA_PANEL] },
  browser_python_package: { workspaces: [BROWSER_PYTHON] },
  portal_builder: {
    workspaces: [PORTAL, STAC],
    paths: [/^tools\/portal-rst-renderer\//, /^examples\//],
  },
  // Keyed by the matrix entry's `language` (CodeQL) or `id` (everything else).
  security: {
    "npm-audit": { paths: [MANIFEST] },
    "stac-audit": { workspaces: [STAC] },
    "dependency-review": { paths: [MANIFEST] },
    "javascript-typescript": {
      paths: [/\.[cm]?[jt]sx?$/, /\.(vue|svelte|astro|html)$/, CODEQL_CONFIG],
    },
    python: { paths: [/\.py$/, CODEQL_CONFIG] },
    actions: { paths: [/^\.github\/(workflows|actions)\//, CODEQL_CONFIG] },
    gitleaks: { always: true },
    zizmor: { paths: [/^\.github\/workflows\//] },
    container: { workspaces: [PORTAL], paths: [/^container\//] },
  },
};

/** The Node versions of the `checks` job: the newest on pull requests, all of them otherwise. */
export const NODE_VERSIONS = { pullRequest: [24], full: [22, 24] };

/** The workspaces under packages/: their name, directory and the workspaces they depend on. */
export function readWorkspaces(root = ROOT) {
  const dir = join(root, "packages");
  const manifests = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, "package.json")))
    .map((entry) => ({
      dir: `packages/${entry.name}`,
      manifest: JSON.parse(readFileSync(join(dir, entry.name, "package.json"), "utf8")),
    }));
  const names = new Set(manifests.map(({ manifest }) => manifest.name));
  return manifests.map(({ dir: path, manifest }) => {
    const all = {
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.peerDependencies,
      ...manifest.optionalDependencies,
    };
    return { name: manifest.name, dir: path, deps: Object.keys(all).filter((d) => names.has(d)) };
  });
}

/** The workspaces *files* change, and every workspace that depends on one of them. */
export function affectedWorkspaces(files, workspaces) {
  const changed = new Set(
    workspaces
      .filter(({ dir }) => files.some((file) => file.startsWith(`${dir}/`)))
      .map(({ name }) => name),
  );
  const affected = new Set(changed);
  for (let grew = true; grew; ) {
    grew = false;
    for (const { name, deps } of workspaces) {
      if (!affected.has(name) && deps.some((dep) => affected.has(dep))) {
        affected.add(name);
        grew = true;
      }
    }
  }
  return affected;
}

/**
 * The plan for one event.
 *
 * @param {object} input
 * @param {string} input.event         The event: only `pull_request` can skip anything.
 * @param {string[] | null} input.files The files the pull request changes; null if unknown.
 * @param {Array<{name: string, dir: string, deps: string[]}>} input.workspaces
 */
export function plan({ event, files, workspaces }) {
  const full = event !== "pull_request" || files === null;
  const everything = full || files.some((file) => EVERYTHING.some((re) => re.test(file)));
  const affected = everything ? new Set() : affectedWorkspaces(files, workspaces);
  const needed = (need) =>
    everything ||
    need.always === true ||
    (need.workspaces ?? []).some((name) => affected.has(name)) ||
    (need.paths ?? []).some((re) => files.some((file) => re.test(file)));
  const each = (needs) =>
    Object.fromEntries(Object.entries(needs).map(([key, need]) => [key, needed(need)]));
  return {
    reason: full
      ? `${event === "pull_request" ? "unknown changes" : event}: everything runs`
      : everything
        ? "the dependency tree, the workflow or its scripts changed: everything runs"
        : `pull request affecting ${affected.size ? [...affected].sort().join(", ") : "no workspace"}`,
    checks_node: event === "pull_request" ? NODE_VERSIONS.pullRequest : NODE_VERSIONS.full,
    auth_gates: needed(NEEDS.auth_gates),
    browser_gates: each(NEEDS.browser_gates),
    browser_python: needed(NEEDS.browser_python),
    jupyterlab_smoke: needed(NEEDS.jupyterlab_smoke),
    browser_python_package: needed(NEEDS.browser_python_package),
    portal_builder: needed(NEEDS.portal_builder),
    security: each(NEEDS.security),
  };
}

/** The files the checked-out pull request merge commit changes, or null if that is not known. */
function changedFiles() {
  const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
  try {
    // A pull_request run checks out the merge commit; its first parent is the base it merges into.
    const parents = git("rev-list", "--parents", "-n", "1", "HEAD").split(/\s+/).slice(1);
    if (parents.length !== 2) {
      console.log(
        `::warning::HEAD is not a merge commit (${parents.length} parents): running everything.`,
      );
      return null;
    }
    return git("diff", "--name-only", "HEAD^1", "HEAD").split("\n").filter(Boolean);
  } catch (error) {
    console.log(
      `::warning::could not list the changed files (${error.message}): running everything.`,
    );
    return null;
  }
}

const show = (value) => (typeof value === "string" ? value : JSON.stringify(value));

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const event = process.env.GITHUB_EVENT_NAME ?? "workflow_dispatch";
  const files = event === "pull_request" ? changedFiles() : null;
  const result = plan({ event, files, workspaces: readWorkspaces() });
  const lines = Object.entries(result).map(([key, value]) => `${key}=${show(value)}`);
  console.log(lines.join("\n"));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = Object.entries(result)
      .filter(([key]) => key !== "reason")
      .flatMap(([key, value]) =>
        typeof value === "object" && !Array.isArray(value)
          ? Object.entries(value).map(
              ([entry, run]) => `| ${key} (${entry}) | ${run ? "runs" : "skipped"} |`,
            )
          : [
              `| ${key} | ${Array.isArray(value) ? value.join(", ") : value ? "runs" : "skipped"} |`,
            ],
      );
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      [`### CI plan`, "", result.reason, "", "| job | |", "|---|---|", ...rows, ""].join("\n"),
    );
  }
}
