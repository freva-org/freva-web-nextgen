import type { DatasetTreeNode, DatasetTreeSource } from "@freva-org/dataset-tree";

export const OPEN_DATASET_MESSAGE = "freva-data:open-dataset";
export const OPEN_EXAMPLE_MESSAGE = "freva-data:open-example";
export const DATA_PANEL_READY_MESSAGE = "freva-data-ready";
export const SHOW_PANEL_MESSAGE = "freva-data:show-panel";
export const PANEL_PARAM = "panel";
export const DATASET_PARAM = "dataset";
export const EXAMPLE_PARAM = "example";
export const ACTION_PARAM = "action";

/** What a dataset request opens: a notebook (the default), the Inspect tab, or the 3D globe. */
export type DatasetAction = "notebook" | "inspect" | "globe";
const DATASET_ACTIONS: readonly string[] = ["notebook", "inspect", "globe"];
const validAction = (value: unknown): value is DatasetAction =>
  typeof value === "string" && DATASET_ACTIONS.includes(value);
const MAX_ID_LENGTH = 2048;
const MAX_REQUESTS = 64;
const MAX_NODES = 20_000;

const validId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_ID_LENGTH;

export function datasetRequest(href: string): string | null {
  try {
    const value = new URL(href).searchParams.get(DATASET_PARAM);
    return validId(value) ? value : null;
  } catch {
    return null;
  }
}

/** The action of a dataset request (`?action=`); anything unknown opens the notebook. */
export function actionRequest(href: string): DatasetAction {
  try {
    const value = new URL(href).searchParams.get(ACTION_PARAM);
    return validAction(value) ? value : "notebook";
  } catch {
    return "notebook";
  }
}

/**
 * A link that opens *id* with *action* on the page at *href*: its address with nothing but the
 * request, so a link copied from a page with other parameters opens the same view only.
 */
export function datasetLink(href: string, id: string, action: DatasetAction = "notebook"): string {
  const url = new URL(href);
  url.search = "";
  url.hash = "";
  url.searchParams.set(DATASET_PARAM, id);
  if (action !== "notebook") url.searchParams.set(ACTION_PARAM, action);
  return url.href;
}

const validExample = (value: unknown): value is string =>
  validId(value) && /^examples\/[^/]+\.ipynb$/.test(value);

export function exampleRequest(href: string): string | null {
  try {
    const value = new URL(href).searchParams.get(EXAMPLE_PARAM);
    return validExample(value) ? value : null;
  } catch {
    return null;
  }
}

export function withoutExampleRequest(href: string): string {
  const url = new URL(href);
  url.searchParams.delete(EXAMPLE_PARAM);
  return url.href;
}

export function exampleFromMessage(data: unknown): string | null {
  const message = data as { type?: unknown; path?: unknown } | null;
  if (!message || message.type !== OPEN_EXAMPLE_MESSAGE) return null;
  return validExample(message.path) ? message.path : null;
}

export function panelRequest(href: string): boolean {
  try {
    return new URL(href).searchParams.get(PANEL_PARAM) === "data";
  } catch {
    return false;
  }
}

export function withoutDatasetRequest(href: string): string {
  const url = new URL(href);
  url.searchParams.delete(DATASET_PARAM);
  url.searchParams.delete(ACTION_PARAM);
  url.searchParams.set(PANEL_PARAM, "data");
  return url.href;
}

export function panelFromMessage(data: unknown): boolean {
  return (data as { type?: unknown } | null)?.type === SHOW_PANEL_MESSAGE;
}

export function datasetFromMessage(data: unknown): string | null {
  const message = data as { type?: unknown; dataset?: unknown } | null;
  if (!message || message.type !== OPEN_DATASET_MESSAGE) return null;
  return validId(message.dataset) ? message.dataset : null;
}

/** The action of a `freva-data:open-dataset` message (its `action`); the notebook by default. */
export function actionFromMessage(data: unknown): DatasetAction {
  const action = (data as { action?: unknown } | null)?.action;
  return validAction(action) ? action : "notebook";
}

const expandable = (node: DatasetTreeNode) =>
  node.kind === "collection" || node.kind === "directory";

const leadsTo = (node: DatasetTreeNode, id: string): number => {
  const prefixes = [node.id, node.path].filter(
    (value): value is string => typeof value === "string" && value.length > 0,
  );
  return Math.max(0, ...prefixes.filter((prefix) => id.startsWith(prefix)).map((p) => p.length));
};

export async function findPath(
  source: DatasetTreeSource,
  id: string,
): Promise<DatasetTreeNode[] | null> {
  const context = { signal: new AbortController().signal };
  const roots = await source.loadRoots(context);
  if (source.complete) {
    const queue: DatasetTreeNode[][] = roots.map((node) => [node]);
    for (let seen = 0; queue.length > 0 && seen < MAX_NODES; seen += 1) {
      const path = queue.shift()!;
      const node = path[path.length - 1]!;
      if (node.id === id) return path;
      if (expandable(node)) {
        for (const child of await source.loadChildren(node, context)) queue.push([...path, child]);
      }
    }
    return null;
  }
  let requests = 0;
  const search = async (
    level: readonly DatasetTreeNode[],
    path: DatasetTreeNode[],
  ): Promise<DatasetTreeNode[] | null> => {
    const hit = level.find((node) => node.id === id);
    if (hit) return [...path, hit];
    const branches = level
      .filter((node) => expandable(node) && leadsTo(node, id) > 0)
      .sort((a, b) => leadsTo(b, id) - leadsTo(a, id));
    for (const branch of branches) {
      if (requests >= MAX_REQUESTS) return null;
      requests += 1;
      const found = await search(await source.loadChildren(branch, context), [...path, branch]);
      if (found) return found;
    }
    return null;
  };
  return search(roots, []);
}
