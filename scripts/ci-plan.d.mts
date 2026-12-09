/** Types for the CI plan. */
export interface Need {
  workspaces?: string[];
  paths?: RegExp[];
  always?: boolean;
}

export interface Workspace {
  name: string;
  dir: string;
  deps: string[];
}

export interface Plan {
  reason: string;
  checks_node: number[];
  auth_gates: boolean;
  browser_gates: Record<string, boolean>;
  browser_python: boolean;
  jupyterlab_smoke: boolean;
  browser_python_package: boolean;
  portal_builder: boolean;
  security: Record<string, boolean>;
}

export declare const EVERYTHING: RegExp[];
export declare const NEEDS: {
  auth_gates: Need;
  browser_gates: Record<string, Need>;
  browser_python: Need;
  jupyterlab_smoke: Need;
  browser_python_package: Need;
  portal_builder: Need;
  security: Record<string, Need>;
};
export declare const NODE_VERSIONS: { pullRequest: number[]; full: number[] };

export declare function readWorkspaces(root?: string): Workspace[];
export declare function affectedWorkspaces(files: string[], workspaces: Workspace[]): Set<string>;
export declare function plan(input: {
  event: string;
  files: string[] | null;
  workspaces: Workspace[];
}): Plan;
