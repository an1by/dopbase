import { computed, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { useQuery, useQueryCache } from "@pinia/colada";
import * as projectsApi from "~/services/projects.api";
import * as environmentsApi from "~/services/environments.api";
import type { AuthMethods } from "~/services/auth.api";
import type { AffectedCounts, Environment, Project } from "~/services";
import type { Workspace } from "~/services/workspaces.api";
import { reaches } from "~/services/access.api";
import { useAuthStore } from "~/stores/auth.store";
import { authMethodsQuery } from "~/queries/auth";
import { loadFailure, onlyWhen, readQuery, shownData } from "~/queries/helpers";
import { useInvalidate } from "~/queries/invalidate";
import {
  environmentsQuery,
  projectsQuery,
  workspacesQuery,
} from "~/queries/projects";
import { secretsQuery } from "~/queries/secrets";
import { runnerTokensQuery } from "~/queries/tokens";
import { formatRelativeTime } from "~/utils/format";
import { levelMeter, type LevelMeter } from "~/utils/level";

/** Environments a closed-up project lists before "Show all". */
export const ENVIRONMENT_PREVIEW = 6;

export interface EnvironmentRow {
  environment: Environment;
  meter: LevelMeter | null;
  updated: string;
  canManage: boolean;
}

export interface ProjectRow {
  project: Project;
  environmentCount: number;
  expanded: boolean;
  environments: EnvironmentRow[];
  /** Environments left out until "Show all". */
  hiddenCount: number;
  canManage: boolean;
}

export interface WorkspaceGroup {
  key: string;
  workspaceId: string | null;
  workspaceName: string | null;
  rows: ProjectRow[];
}

export type NameDialogState =
  | { kind: "new-project"; workspaceId?: string }
  | { kind: "rename-project"; project: Project }
  | { kind: "new-environment"; project: Project }
  | { kind: "rename-environment"; environment: Environment };

export type DeleteState =
  | { kind: "project"; project: Project }
  | { kind: "environment"; environment: Environment };

/**
 * Projects controller: the project tree on /projects. Loads every project
 * and every environment the viewer reaches in two requests, filters them,
 * opens and closes projects like an accordion, and owns the create,
 * rename and delete dialogs.
 *
 * Mutations reload the tree after they succeed. Dialog actions throw on
 * failure so the dialog can show the error.
 */
export function useProjectsController() {
  const router = useRouter();
  const auth = useAuthStore();
  const cache = useQueryCache();
  const invalidate = useInvalidate();

  const workspaceList = useQuery(workspacesQuery);
  const projectList = useQuery(projectsQuery);
  const environmentList = useQuery(() => environmentsQuery(null));
  const workspacesData = shownData<Workspace[]>(workspaceList);
  const workspaces = computed(() => workspacesData.value ?? []);
  const projectData = shownData<Project[]>(projectList);
  const environmentData = shownData<Environment[]>(environmentList);
  /** Null until both lists have loaded, so the tree never shows half. */
  const projects = computed(() => {
    if (!projectData.value || !environmentData.value) return null;
    return [...projectData.value].sort((a, b) => {
      const wsRankA = a.workspaceName ? 0 : 1;
      const wsRankB = b.workspaceName ? 0 : 1;
      const wsA = a.workspaceName ?? "";
      const wsB = b.workspaceName ?? "";
      return (
        wsRankA - wsRankB ||
        wsA.localeCompare(wsB) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id)
      );
    });
  });
  const environments = computed(() => environmentData.value ?? []);
  const projectsFailure = loadFailure(projectList, "Could not load projects.");
  const environmentsFailure = loadFailure(
    environmentList,
    "Could not load projects.",
  );
  const loadError = computed(
    () => projectsFailure.value ?? environmentsFailure.value,
  );
  const filter = ref("");
  const expanded = ref(new Set<string>());
  const showingAll = ref(new Set<string>());

  async function load(): Promise<void> {
    await Promise.all([
      workspaceList.refetch(),
      projectList.refetch(),
      environmentList.refetch(),
    ]);
  }

  // Open the first project the first time the tree shows, cached or not.
  let opened = false;
  watch(
    projects,
    (list) => {
      if (opened || list === null) return;
      opened = true;
      if (list[0]) expanded.value = new Set([list[0].id]);
    },
    { immediate: true },
  );

  // ---------------------------------------------------------------------------
  // Setup checklist
  // ---------------------------------------------------------------------------

  /**
   * Root on a server with no projects is finishing setup, so the empty
   * state carries on the setup steps instead of a plain invitation.
   */
  const showSetupChecklist = computed(
    () => auth.isRoot && projects.value?.length === 0,
  );
  const accountEmail = computed(() => auth.session?.email ?? "");
  // Best effort. The sign-in step falls back to generic copy without it.
  const signInMethodsQuery = useQuery(() =>
    onlyWhen(showSetupChecklist.value, authMethodsQuery),
  );
  const signInMethods = shownData<AuthMethods>(signInMethodsQuery);

  // The server checks every action; these only hide what it would refuse.
  // Responses without a level come from servers that predate grants.
  const canCreateProjects = computed(() => auth.can("projects.create"));
  const managesProject = (project: Project): boolean =>
    reaches(project.level ?? "project_manager", "project_manager");
  const managesEnvironment = (environment: Environment): boolean =>
    reaches(environment.level ?? "manage", "manage");

  function environmentRow(environment: Environment): EnvironmentRow {
    return {
      environment,
      meter: environment.level ? levelMeter(environment.level) : null,
      updated: formatRelativeTime(environment.updatedAt),
      canManage: managesEnvironment(environment),
    };
  }

  const rows = computed<ProjectRow[]>(() => {
    const query = filter.value.trim().toLowerCase();
    const result: ProjectRow[] = [];
    for (const project of projects.value ?? []) {
      const own = environments.value
        .filter((environment) => environment.projectId === project.id)
        .sort((a, b) => a.name.localeCompare(b.name));
      const nameMatches =
        project.name.toLowerCase().includes(query) ||
        (project.workspaceName?.toLowerCase().includes(query) ?? false);
      const envMatches = own.filter((environment) =>
        environment.name.toLowerCase().includes(query),
      );
      if (query && !nameMatches && envMatches.length === 0) continue;

      // A filter that matches environments opens their project and lists
      // only those; one that matches the project name lists them all.
      const listed = query && !nameMatches ? envMatches : own;
      const isExpanded =
        (query !== "" && envMatches.length > 0) ||
        expanded.value.has(project.id);
      const showAll = query !== "" || showingAll.value.has(project.id);
      const shown = showAll ? listed : listed.slice(0, ENVIRONMENT_PREVIEW);
      result.push({
        project,
        environmentCount: own.length,
        expanded: isExpanded,
        environments: isExpanded ? shown.map(environmentRow) : [],
        hiddenCount: isExpanded ? listed.length - shown.length : 0,
        canManage: managesProject(project),
      });
    }
    return result;
  });

  const workspaceOptions = computed(() => {
    if (workspaces.value.length === 0) return [];
    const sorted = [...workspaces.value].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    return [
      { value: "", label: "No workspace" },
      ...sorted.map((ws) => ({ value: ws.id, label: ws.name })),
    ];
  });

  const workspaceGroups = computed<WorkspaceGroup[]>(() => {
    const groups: WorkspaceGroup[] = [];
    const byKey = new Map<string, WorkspaceGroup>();
    for (const row of rows.value) {
      const name = row.project.workspaceName ?? null;
      const key = name ? `ws:${name}` : "unscoped";
      let group = byKey.get(key);
      if (!group) {
        const resolvedId =
          row.project.workspaceId ??
          (name
            ? (workspaces.value.find((ws) => ws.name === name)?.id ?? null)
            : null);
        group = {
          key,
          workspaceId: resolvedId,
          workspaceName: name,
          rows: [],
        };
        byKey.set(key, group);
        groups.push(group);
      } else if (!group.workspaceId && row.project.workspaceId) {
        group.workspaceId = row.project.workspaceId;
      }
      group.rows.push(row);
    }
    return groups;
  });

  const showWorkspaceHeaders = computed(() =>
    workspaceGroups.value.some((group) => group.workspaceName !== null),
  );

  function toggleProject(projectId: string): void {
    const next = new Set(expanded.value);
    if (next.has(projectId)) next.delete(projectId);
    else next.add(projectId);
    expanded.value = next;
  }

  function showAllEnvironments(projectId: string): void {
    showingAll.value = new Set(showingAll.value).add(projectId);
  }

  function workspaceForEnvironment(environment: Environment): string | null {
    return (
      environment.workspaceName ??
      projects.value?.find(
        (candidate) => candidate.id === environment.projectId,
      )?.workspaceName ??
      null
    );
  }

  function projectRouteTarget(project: Project): string {
    const duplicates =
      projects.value?.filter((candidate) => candidate.name === project.name)
        .length ?? 0;
    return !project.workspaceName && duplicates > 1 ? project.id : project.name;
  }

  function openEnvironment(environment: Environment): void {
    const ws = workspaceForEnvironment(environment);
    if (ws) {
      void router.push({
        name: "ws-environment",
        params: {
          workspaceSlug: ws,
          projectRef: environment.projectName,
          environmentName: environment.name,
        },
      });
      return;
    }
    const owner = projects.value?.find(
      (candidate) => candidate.id === environment.projectId,
    );
    void router.push({
      name: "environment",
      params: {
        projectRef: owner ? projectRouteTarget(owner) : environment.projectId,
        environmentName: environment.name,
      },
    });
  }

  function openProjectAccess(project: Project): void {
    if (project.workspaceName) {
      void router.push({
        name: "ws-project-access",
        params: {
          workspaceSlug: project.workspaceName,
          projectRef: project.name,
        },
      });
      return;
    }
    void router.push({
      name: "project-access",
      params: { projectRef: projectRouteTarget(project) },
    });
  }

  // -------------------------------------------------------------------------
  // Create and rename
  // -------------------------------------------------------------------------

  const nameDialog = ref<NameDialogState | null>(null);

  const nameDialogCopy = computed(() => {
    const dialog = nameDialog.value;
    switch (dialog?.kind) {
      case "rename-project":
        return {
          title: "Rename project",
          label: "Project name",
          initialName: dialog.project.name,
          submitLabel: "Rename",
          hint: "Names are unique on this server. Example: payment-service",
          placeholder: "e.g. payment-service",
          workspaceOptions: undefined,
          initialWorkspaceId: "",
        };
      case "new-environment":
        return {
          title: `New environment in ${dialog.project.name}`,
          label: "Environment name",
          initialName: "",
          submitLabel: "Create",
          hint: "Example: local, stag, prod",
          placeholder: "e.g. prod",
          workspaceOptions: undefined,
          initialWorkspaceId: "",
        };
      case "rename-environment":
        return {
          title: "Rename environment",
          label: "Environment name",
          initialName: dialog.environment.name,
          submitLabel: "Rename",
          hint: "Links to the old name stop working.",
          placeholder: "e.g. prod",
          workspaceOptions: undefined,
          initialWorkspaceId: "",
        };
      default:
        return {
          title: "New project",
          label: "Project name",
          initialName: "",
          submitLabel: "Create",
          hint:
            workspaceOptions.value.length > 0
              ? "Names are unique within a workspace. Example: payment-service"
              : "Names are unique on this server. Example: payment-service",
          placeholder: "e.g. payment-service",
          workspaceOptions:
            workspaceOptions.value.length > 0
              ? workspaceOptions.value
              : undefined,
          initialWorkspaceId:
            dialog?.kind === "new-project" ? (dialog.workspaceId ?? "") : "",
        };
    }
  });

  async function submitName(name: string, workspaceId?: string): Promise<void> {
    const dialog = nameDialog.value;
    if (!dialog) return;
    switch (dialog.kind) {
      case "new-project": {
        const selectedWorkspaceId = workspaceId?.trim() || undefined;
        const created = selectedWorkspaceId
          ? await projectsApi.createProject(name, {
              workspaceId: selectedWorkspaceId,
            })
          : await projectsApi.createProject(name);
        // The project page looks the project up in the cached list, so the
        // list has to know it before the page opens.
        await invalidate.projectTreeChanged();
        if (created.workspaceName) {
          void router.push({
            name: "ws-project",
            params: {
              workspaceSlug: created.workspaceName,
              projectRef: created.name,
            },
          });
        } else {
          void router.push({
            name: "project",
            params: { projectRef: created.name },
          });
        }
        return;
      }
      case "rename-project":
        await projectsApi.renameProject(dialog.project.id, name);
        break;
      case "new-environment": {
        const created = await environmentsApi.createEnvironment(
          dialog.project.id,
          name,
        );
        expanded.value = new Set(expanded.value).add(dialog.project.id);
        await invalidate.projectTreeChanged();
        if (dialog.project.workspaceName) {
          void router.push({
            name: "ws-environment",
            params: {
              workspaceSlug: dialog.project.workspaceName,
              projectRef: dialog.project.name,
              environmentName: created.name,
            },
          });
        } else {
          void router.push({
            name: "environment",
            params: {
              projectRef: projectRouteTarget(dialog.project),
              environmentName: created.name,
            },
          });
        }
        return;
      }
      case "rename-environment":
        await environmentsApi.renameEnvironment(dialog.environment.id, name);
        break;
    }
    await invalidate.projectTreeChanged();
  }

  // -------------------------------------------------------------------------
  // Delete
  // -------------------------------------------------------------------------

  const deleting = ref<DeleteState | null>(null);
  const deleteCounts = ref<Array<{ label: string; count: number }>>([]);
  const deleteLoading = ref(false);
  const deleteError = ref<string | null>(null);
  let deleteRequest = 0;

  async function startDelete(target: DeleteState): Promise<void> {
    const current = ++deleteRequest;
    deleting.value = target;
    deleteError.value = null;
    deleteCounts.value = [];
    if (target.kind !== "environment") return;
    const id = target.environment.id;
    try {
      // Counts for a destructive confirmation are read fresh.
      const [secrets, tokens] = await Promise.all([
        readQuery(cache, secretsQuery(id), { fresh: true }),
        readQuery(cache, runnerTokensQuery(id), { fresh: true }),
      ]);
      if (current !== deleteRequest || deleting.value === null) return;
      deleteCounts.value = [
        { label: "secrets", count: secrets.length },
        { label: "runner tokens", count: tokens.length },
      ];
    } catch {
      // The preview is best effort. Deletion still confirms by name.
    }
  }

  function cancelDelete(): void {
    if (!deleteLoading.value) deleting.value = null;
  }

  async function confirmDelete(): Promise<AffectedCounts | null> {
    const target = deleting.value;
    if (!target) return null;
    deleteLoading.value = true;
    deleteError.value = null;
    try {
      const affected =
        target.kind === "project"
          ? await projectsApi.deleteProject(target.project.id)
          : await environmentsApi.deleteEnvironment(target.environment.id);
      deleting.value = null;
      await (target.kind === "project"
        ? invalidate.projectDeleted(target.project.id)
        : invalidate.environmentDeleted(target.environment.id));
      return affected;
    } catch {
      deleteError.value =
        target.kind === "project"
          ? "The project could not be deleted."
          : "The environment could not be deleted.";
      return null;
    } finally {
      deleteLoading.value = false;
    }
  }

  return {
    workspaces,
    projects,
    loadError,
    load,
    filter,
    rows,
    workspaceGroups,
    showWorkspaceHeaders,
    toggleProject,
    showAllEnvironments,
    openEnvironment,
    openProjectAccess,
    canCreateProjects,
    showSetupChecklist,
    accountEmail,
    signInMethods,
    nameDialog,
    nameDialogCopy,
    submitName,
    deleting,
    deleteCounts,
    deleteLoading,
    deleteError,
    startDelete,
    cancelDelete,
    confirmDelete,
  };
}

export type ProjectsController = ReturnType<typeof useProjectsController>;
