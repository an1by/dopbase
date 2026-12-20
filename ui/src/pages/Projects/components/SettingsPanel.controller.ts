import { computed, ref, watch, type Ref } from "vue";
import { useRouter } from "vue-router";
import { useQuery, useQueryCache } from "@pinia/colada";
import * as projectsApi from "~/services/projects.api";
import * as environmentsApi from "~/services/environments.api";
import { reaches } from "~/services/access.api";
import type { Grant } from "~/services/access.api";
import type { Environment, Project } from "~/services";
import { errorMessage } from "~/services/api-errors";
import { projectAccessQuery } from "~/queries/access";
import { onlyWhen } from "~/queries/helpers";
import { useInvalidate } from "~/queries/invalidate";
import { environmentContentsQuery } from "~/queries/projects";
import { formatList } from "~/utils/format";
import { isActiveToken } from "./RunDialog.controller";

export interface EnvironmentStats {
  /** Null when the count couldn't be read. */
  secrets: number | null;
  tokens: number | null;
}

export type SettingsDialog =
  | { kind: "new-environment" }
  | { kind: "rename-environment"; environment: Environment };

export type SettingsDelete =
  { kind: "project" } | { kind: "environment"; environment: Environment };

/**
 * Settings panel controller: the project's name, its environments with
 * protection and counts, and deleting either. Project managers only, so
 * every count it reads is one they may see.
 *
 * `changed` runs after anything that alters the environment list, so the
 * page and its switchers stay in step.
 */
export function useSettingsPanelController(
  project: Ref<Project | null>,
  environments: Ref<Environment[]>,
  changed: () => Promise<void> | void,
) {
  const router = useRouter();
  const cache = useQueryCache();
  const invalidate = useInvalidate();
  // Deleting the project leaves the page, so nothing on it refetches.
  const markStale = useInvalidate({ refetch: false });

  const name = ref("");
  const savingName = ref(false);
  const nameError = ref<string | null>(null);
  const actionError = ref<string | null>(null);

  // Counts come from the same cached lists the Secrets and Tokens tabs use.
  const environmentIds = computed(() =>
    environments.value.map((environment) => environment.id),
  );
  const contents = useQuery(() =>
    onlyWhen(
      environmentIds.value.length > 0,
      environmentContentsQuery({ cache, environmentIds: environmentIds.value }),
    ),
  );
  /** Secret and active token counts per environment. */
  const stats = computed<Record<string, EnvironmentStats>>(() =>
    Object.fromEntries(
      Object.entries(contents.data.value ?? {}).map(([id, own]) => [
        id,
        {
          secrets: own.secrets?.length ?? null,
          tokens:
            own.tokens?.filter((token) => isActiveToken(token)).length ?? null,
        },
      ]),
    ),
  );
  const access = useQuery(() =>
    onlyWhen(
      project.value !== null,
      projectAccessQuery(project.value?.id ?? ""),
    ),
  );
  const grants = computed<Grant[]>(() => access.data.value?.grants ?? []);

  watch(
    () => project.value?.name,
    (current) => {
      name.value = current ?? "";
    },
    { immediate: true },
  );

  const nameChanged = computed(
    () => name.value.trim() !== "" && name.value.trim() !== project.value?.name,
  );

  async function saveName(): Promise<void> {
    const current = project.value;
    if (!current || !nameChanged.value) return;
    savingName.value = true;
    nameError.value = null;
    try {
      const renamed = await projectsApi.renameProject(
        current.id,
        name.value.trim(),
      );
      const ws = renamed.workspaceName ?? current.workspaceName ?? null;
      if (ws) {
        await router.replace({
          name: "ws-project-settings",
          params: { workspaceSlug: ws, projectRef: renamed.name },
        });
      } else {
        await router.replace({
          name: "project-settings",
          params: { projectRef: renamed.name },
        });
      }
      // The new address unmounts this panel until the project list has the
      // new name, so a `changed` event would never reach the page.
      await invalidate.projectTreeChanged();
    } catch (cause) {
      nameError.value = errorMessage(cause, "Could not rename the project.");
    } finally {
      savingName.value = false;
    }
  }

  const canManage = (environment: Environment): boolean =>
    reaches(environment.level ?? "manage", "manage");

  async function setProtected(
    environment: Environment,
    value: boolean,
  ): Promise<void> {
    actionError.value = null;
    try {
      await environmentsApi.setEnvironmentProtected(environment.id, value);
      await changed();
    } catch (cause) {
      actionError.value = errorMessage(
        cause,
        "Could not change the environment's protection.",
      );
    }
  }

  // ---------------------------------------------------------------------
  // Create and rename environments
  // ---------------------------------------------------------------------

  const dialog = ref<SettingsDialog | null>(null);

  async function submitName(value: string): Promise<void> {
    const current = dialog.value;
    if (!current || !project.value) return;
    if (current.kind === "new-environment") {
      await environmentsApi.createEnvironment(project.value.name, value);
    } else {
      await environmentsApi.renameEnvironment(current.environment.id, value);
    }
    await changed();
  }

  // ---------------------------------------------------------------------
  // Delete
  // ---------------------------------------------------------------------

  const deleting = ref<SettingsDelete | null>(null);
  const deleteLoading = ref(false);
  const deleteError = ref<string | null>(null);

  /** `count` is null when the list behind it couldn't be read. */
  interface Part {
    count: number | null;
    one: string;
    many: string;
  }

  /**
   * Null unless every environment's list was read: a sum over the ones that
   * loaded would read as the whole total.
   */
  function total(field: keyof EnvironmentStats): number | null {
    let sum = 0;
    for (const environment of environments.value) {
      const value = stats.value[environment.id]?.[field];
      if (value === null || value === undefined) return null;
      sum += value;
    }
    return sum;
  }

  const projectParts = computed<Part[]>(() => [
    {
      count: environments.value.length,
      one: "environment",
      many: "environments",
    },
    { count: total("secrets"), one: "secret", many: "secrets" },
    { count: total("tokens"), one: "runner token", many: "runner tokens" },
    { count: grants.value.length, one: "grant", many: "grants" },
  ]);

  /**
   * The confirm dialog prints every count as a number, so a count that
   * couldn't be read is left out rather than shown as 0.
   */
  function knownCounts(parts: Part[]): Array<{ label: string; count: number }> {
    return parts.flatMap((part) =>
      part.count === null
        ? []
        : [
            {
              label: part.count === 1 ? part.one : part.many,
              count: part.count,
            },
          ],
    );
  }

  const deleteCounts = computed(() => {
    const target = deleting.value;
    if (!target) return [];
    if (target.kind === "project") return knownCounts(projectParts.value);
    const own = stats.value[target.environment.id];
    return knownCounts([
      {
        count: own?.secrets ?? null,
        one: "secret and its history",
        many: "secrets and their history",
      },
      {
        count: own?.tokens ?? null,
        one: "runner token",
        many: "runner tokens",
      },
      {
        count: grants.value.filter(
          (grant) => grant.scopeId === target.environment.id,
        ).length,
        one: "grant on this environment",
        many: "grants on this environment",
      },
    ]);
  });

  /** "Deletes 3 environments, 44 secrets, 3 runner tokens and 5 grants." */
  const projectDeleteSummary = computed(() => {
    const parts = projectParts.value.map((part) =>
      part.count === null
        ? `their ${part.many}`
        : `${part.count} ${part.count === 1 ? part.one : part.many}`,
    );
    return `Deletes ${formatList(parts)}. Audit events stay.`;
  });

  function startDelete(target: SettingsDelete): void {
    deleteError.value = null;
    deleting.value = target;
  }

  function cancelDelete(): void {
    if (!deleteLoading.value) deleting.value = null;
  }

  async function confirmDelete(): Promise<void> {
    const target = deleting.value;
    if (!target || !project.value) return;
    deleteLoading.value = true;
    deleteError.value = null;
    try {
      if (target.kind === "project") {
        await projectsApi.deleteProject(project.value.id);
        deleting.value = null;
        void markStale.projectDeleted(project.value.id);
        await router.push({ name: "projects" });
        return;
      }
      await environmentsApi.deleteEnvironment(target.environment.id);
      deleting.value = null;
      await changed();
    } catch (cause) {
      deleteError.value = errorMessage(
        cause,
        target.kind === "project"
          ? "The project could not be deleted."
          : "The environment could not be deleted.",
      );
    } finally {
      deleteLoading.value = false;
    }
  }

  return {
    name,
    nameChanged,
    savingName,
    nameError,
    saveName,
    actionError,
    stats,
    canManage,
    setProtected,
    dialog,
    submitName,
    deleting,
    deleteCounts,
    deleteLoading,
    deleteError,
    projectDeleteSummary,
    startDelete,
    cancelDelete,
    confirmDelete,
  };
}
