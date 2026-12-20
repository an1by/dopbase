import { apiRequest } from "./http.client";
import type { Level } from "./access.api";

export interface Project {
  id: string;
  name: string;
  /** What you can do to the project itself. */
  level?: Level;
  workspaceId?: string | null;
  workspaceName?: string | null;
  relativePath?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AffectedCounts {
  projects: number;
  environments: number;
  secrets: number;
  tokens: number;
}

export interface SecretEntry {
  key: string;
  value: string;
}

export interface InitProjectRequest {
  projectName: string;
  environmentName: string;
  entries: SecretEntry[];
}

export interface InitProjectResponse {
  project: Project;
  environmentId: string;
  secretCount: number;
}

const BASE = "/api/v1/projects";

function encodeProjectRef(projectRef: string): string {
  return projectRef
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("%2F");
}

export async function listProjects(signal?: AbortSignal): Promise<Project[]> {
  const { data } = await apiRequest<Project[]>(BASE, { signal });
  return data;
}

export async function createProject(
  name: string,
  options?: { workspaceId?: string; relativePath?: string },
): Promise<Project> {
  const body = options?.workspaceId
    ? {
        name,
        workspaceId: options.workspaceId,
        relativePath: options.relativePath,
      }
    : { name };
  const { data } = await apiRequest<Project>(BASE, {
    method: "POST",
    body,
  });
  return data;
}

/** Creates a project, its first environment, and imported secrets at once. */
export async function initProject(
  request: InitProjectRequest,
): Promise<InitProjectResponse> {
  const { data } = await apiRequest<InitProjectResponse>(`${BASE}/init`, {
    method: "POST",
    body: {
      projectName: request.projectName,
      environmentName: request.environmentName,
      entries: request.entries,
    },
  });
  return data;
}

/**
 * Fetches one project. `projectRef` accepts either the unique name or the
 * immutable `prj_…` id.
 */
export async function showProject(projectRef: string): Promise<Project> {
  const { data } = await apiRequest<Project>(
    `${BASE}/${encodeProjectRef(projectRef)}`,
  );
  return data;
}

export async function renameProject(
  projectRef: string,
  name: string,
): Promise<Project> {
  const { data } = await apiRequest<Project>(
    `${BASE}/${encodeProjectRef(projectRef)}`,
    { method: "PATCH", body: { name } },
  );
  return data;
}

export async function deleteProject(
  projectRef: string,
): Promise<AffectedCounts> {
  const { data } = await apiRequest<{ affected: AffectedCounts }>(
    `${BASE}/${encodeProjectRef(projectRef)}`,
    { method: "DELETE" },
  );
  return data.affected;
}

export async function setProjectLocation(
  projectRef: string,
  workspaceId: string | null,
  relativePath: string | null,
): Promise<Project> {
  const { data } = await apiRequest<Project>(
    `${BASE}/${encodeProjectRef(projectRef)}/location`,
    {
      method: "PATCH",
      body: { workspaceId, relativePath },
    },
  );
  return data;
}
