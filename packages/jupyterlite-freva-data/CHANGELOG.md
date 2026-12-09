# @freva-org/jupyterlite-freva-data

## 2610.3.0

### Minor Changes

- 44ee059: Dataset requests take an action: `?dataset=<id>&action=inspect` (or `globe`) opens the Inspect tab (or the 3D globe) instead of a notebook, and the Inspect tab has a **Copy link** button for such a link.

## 2610.2.1

### Patch Changes

- 3577e8a: Code scanning fixes. `databrowser` no longer breaks on a link or query whose facet key is an `Object.prototype` name (`__proto__`, `constructor`, `toString`, ...). Trailing slashes, newlines and spaces are trimmed in linear time instead of with backtracking regular expressions.
- Updated dependencies [3577e8a]
- Updated dependencies [cad8488]
  - @freva-org/data-inspector@2610.1.1

## 2610.2.0

### Minor Changes

- 89d1c72: - `buildPanelData()` and `dataPanelSite()` give the panel's data file and settings for any site preparing a notebook with `@freva-org/jupyterlite-freva-kernel/prepare`.
  - The panel's live-tree recipes come from `@freva-org/dataset-tree/recipes`

### Patch Changes

- Updated dependencies [0b4e35c]
  - @freva-org/dataset-tree@2610.2.0

## 2610.1.1

### Patch Changes

- 21ee06c: The data panel opens an example as the visitor's own copy from `?example=` or a `freva-data:open-example` message

## 2610.1.0

### Minor Changes

- 053da9c: `?dataset=<id>` opens the selected dataset's notebook, and `?panel=data` opens the panel itsef.

### Patch Changes

- Updated dependencies [a4c7c65]
- Updated dependencies [50de27b]
  - @freva-org/data-inspector@2610.1.0
  - @freva-org/dataset-tree@2610.1.0

## 2610.0.1

### Patch Changes

- 68541db: The selection card keeps one height, so the tree never moves on a click.

## 2610.0.0

### Major Changes

- e7ef9b6: New package: a dataset-tree data panel for JupyterLite and JupyterLab.

### Patch Changes

- Updated dependencies [643fd97]
  - @freva-org/data-inspector@2610.0.0
