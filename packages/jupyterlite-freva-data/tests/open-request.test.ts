import { describe, expect, it } from "vitest";
import type { DatasetTreeNode, DatasetTreeSource } from "@freva-org/dataset-tree";

import {
  OPEN_DATASET_MESSAGE,
  OPEN_EXAMPLE_MESSAGE,
  actionFromMessage,
  actionRequest,
  datasetFromMessage,
  datasetLink,
  datasetRequest,
  exampleFromMessage,
  exampleRequest,
  findPath,
  panelFromMessage,
  panelRequest,
  withoutDatasetRequest,
  withoutExampleRequest,
} from "../src/open-request.js";

const LAB = "https://portal.example/showroom/notebook/lab/index.html";

const node = (id: string, kind: DatasetTreeNode["kind"], name = id): DatasetTreeNode =>
  ({ id, kind, name, path: id }) as DatasetTreeNode;

function s3Like(): { source: DatasetTreeSource; requests: string[] } {
  const tree: Record<string, DatasetTreeNode[]> = {
    "s3://eerie/": [node("s3://eerie/a/", "directory"), node("s3://eerie/b/", "directory")],
    "s3://eerie/b/": [node("s3://eerie/b/x.zarr/", "dataset")],
  };
  const requests: string[] = [];
  return {
    requests,
    source: {
      loadRoots: async () => [node("s3://cmip6/", "collection"), node("s3://eerie/", "collection")],
      loadChildren: async (parent) => {
        requests.push(parent.id);
        return tree[parent.id] ?? [];
      },
    },
  };
}

describe("a request to open a dataset", () => {
  it("is read from ?dataset= and removed from the address, other parameters kept", () => {
    const href = `${LAB}?theme=dark&dataset=${encodeURIComponent("s3://eerie/b/x.zarr/")}`;
    expect(datasetRequest(href)).toBe("s3://eerie/b/x.zarr/");
    expect(withoutDatasetRequest(href)).toBe(`${LAB}?theme=dark&panel=data`);
    expect(withoutDatasetRequest(`${LAB}?panel=data&dataset=x`)).toBe(`${LAB}?panel=data`);
    expect(panelRequest(`${LAB}?panel=data`)).toBe(true);
    expect(panelRequest(`${LAB}?panel=files`)).toBe(false);
    expect(panelFromMessage({ type: "freva-data:show-panel" })).toBe(true);
    expect(panelFromMessage({ type: "freva-data:open-dataset" })).toBe(false);
    expect(datasetRequest(LAB)).toBeNull();
    expect(datasetRequest(`${LAB}?dataset=`)).toBeNull();
    expect(datasetRequest(`${LAB}?dataset=${"x".repeat(3000)}`)).toBeNull();
  });

  it("is read from the framing page's message, and nothing else", () => {
    expect(datasetFromMessage({ type: OPEN_DATASET_MESSAGE, dataset: "s3://eerie/" })).toBe(
      "s3://eerie/",
    );
    expect(datasetFromMessage({ type: "other", dataset: "s3://eerie/" })).toBeNull();
    expect(datasetFromMessage({ type: OPEN_DATASET_MESSAGE, dataset: 3 })).toBeNull();
    expect(datasetFromMessage(null)).toBeNull();
  });
});

describe("the action of a dataset request", () => {
  const store = encodeURIComponent("s3://eerie/b/x.zarr/");

  it("is read from ?action=, the notebook unless it names another view", () => {
    expect(actionRequest(`${LAB}?dataset=${store}&action=inspect`)).toBe("inspect");
    expect(actionRequest(`${LAB}?dataset=${store}&action=globe`)).toBe("globe");
    expect(actionRequest(`${LAB}?dataset=${store}&action=notebook`)).toBe("notebook");
    expect(actionRequest(`${LAB}?dataset=${store}`)).toBe("notebook");
    expect(actionRequest(`${LAB}?dataset=${store}&action=delete`)).toBe("notebook");
    expect(actionRequest("not a url")).toBe("notebook");
  });

  it("is dropped from the address with the request", () => {
    expect(withoutDatasetRequest(`${LAB}?theme=dark&dataset=${store}&action=inspect`)).toBe(
      `${LAB}?theme=dark&panel=data`,
    );
  });

  it("is read from the framing page's message, the notebook by default", () => {
    const message = { type: OPEN_DATASET_MESSAGE, dataset: "s3://eerie/" };
    expect(actionFromMessage({ ...message, action: "inspect" })).toBe("inspect");
    expect(actionFromMessage({ ...message, action: "globe" })).toBe("globe");
    expect(actionFromMessage(message)).toBe("notebook");
    expect(actionFromMessage({ ...message, action: 1 })).toBe("notebook");
    expect(actionFromMessage(null)).toBe("notebook");
  });
});

describe("a link to a dataset", () => {
  it("is the page's address with the request only, and reads back as the same request", () => {
    const page = `${LAB}?theme=dark&path=notes.ipynb#cell-3`;
    const link = datasetLink(page, "s3://eerie/b/x.zarr/", "inspect");
    expect(link).toBe(
      `${LAB}?dataset=${encodeURIComponent("s3://eerie/b/x.zarr/")}&action=inspect`,
    );
    expect(datasetRequest(link)).toBe("s3://eerie/b/x.zarr/");
    expect(actionRequest(link)).toBe("inspect");
  });

  it("leaves the action out for the notebook, the default", () => {
    const link = datasetLink(LAB, "s3://eerie/b/x.zarr/");
    expect(new URL(link).searchParams.has("action")).toBe(false);
    expect(actionRequest(link)).toBe("notebook");
  });
});

describe("a request to open an example notebook", () => {
  it("is read from ?example= and removed from the address, other parameters kept", () => {
    const href = `${LAB}?theme=dark&example=${encodeURIComponent("examples/01_map.ipynb")}`;
    expect(exampleRequest(href)).toBe("examples/01_map.ipynb");
    expect(withoutExampleRequest(href)).toBe(`${LAB}?theme=dark`);
    expect(exampleRequest(LAB)).toBeNull();
    expect(exampleRequest(`${LAB}?example=`)).toBeNull();
    expect(exampleRequest(`${LAB}?example=../secret.ipynb`)).toBeNull();
    expect(exampleRequest(`${LAB}?example=examples/a/b.ipynb`)).toBeNull();
    expect(exampleRequest(`${LAB}?example=examples/notes.txt`)).toBeNull();
  });

  it("is read from the framing page's message, and nothing else", () => {
    expect(exampleFromMessage({ type: OPEN_EXAMPLE_MESSAGE, path: "examples/01_map.ipynb" })).toBe(
      "examples/01_map.ipynb",
    );
    expect(
      exampleFromMessage({ type: OPEN_DATASET_MESSAGE, path: "examples/01_map.ipynb" }),
    ).toBeNull();
    expect(exampleFromMessage({ type: OPEN_EXAMPLE_MESSAGE, path: "/etc/passwd" })).toBeNull();
    expect(exampleFromMessage(null)).toBeNull();
  });
});

describe("finding the requested node in the panel's own tree", () => {
  it("walks only the branches leading to it", async () => {
    const { source, requests } = s3Like();
    const found = await findPath(source, "s3://eerie/b/x.zarr/");
    expect(found?.map((node) => node.id)).toEqual([
      "s3://eerie/",
      "s3://eerie/b/",
      "s3://eerie/b/x.zarr/",
    ]);
    expect(requests).toEqual(["s3://eerie/", "s3://eerie/b/"]);
  });

  it("finds nothing for an id the tree does not have, without listing anything else", async () => {
    const { source, requests } = s3Like();
    expect(await findPath(source, "s3://eerie/b/y.zarr/")).toBeNull();
    expect(await findPath(source, "https://evil.example/x.zarr")).toBeNull();
    expect(requests).toEqual(["s3://eerie/", "s3://eerie/b/"]);
  });

  it("follows storage paths when the roots have ids of their own, preferring the closest", async () => {
    const tree: Record<string, DatasetTreeNode[]> = {
      reanalysis: [
        {
          id: "s3://archive/reanalysis/era5.zarr/",
          kind: "dataset",
          name: "era5.zarr",
          path: "s3://archive/reanalysis/era5.zarr/",
        } as DatasetTreeNode,
      ],
      archive: [
        {
          id: "s3://archive/other/",
          kind: "directory",
          name: "other",
          path: "s3://archive/other/",
        } as DatasetTreeNode,
      ],
    };
    const requests: string[] = [];
    const source: DatasetTreeSource = {
      loadRoots: async () => [
        {
          id: "archive",
          kind: "collection",
          name: "archive",
          path: "s3://archive/",
        } as DatasetTreeNode,
        {
          id: "reanalysis",
          kind: "collection",
          name: "reanalysis",
          path: "s3://archive/reanalysis/",
        } as DatasetTreeNode,
      ],
      loadChildren: async (parent) => {
        requests.push(parent.id);
        return tree[parent.id] ?? [];
      },
    };
    const found = await findPath(source, "s3://archive/reanalysis/era5.zarr/");
    expect(found?.map((node) => node.id)).toEqual([
      "reanalysis",
      "s3://archive/reanalysis/era5.zarr/",
    ]);
    expect(requests).toEqual(["reanalysis"]);
  });

  it("searches a complete snapshot whatever its ids look like", async () => {
    const children: Record<string, DatasetTreeNode[]> = {
      c1: [node("d7", "dataset", "tas.zarr")],
    };
    const source: DatasetTreeSource = {
      complete: true,
      loadRoots: async () => [node("c1", "collection")],
      loadChildren: async (parent) => children[parent.id] ?? [],
    };
    expect((await findPath(source, "d7"))?.map((node) => node.id)).toEqual(["c1", "d7"]);
    expect(await findPath(source, "d8")).toBeNull();
  });
});
