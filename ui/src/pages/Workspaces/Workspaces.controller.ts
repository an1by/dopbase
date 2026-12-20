import { computed, onMounted, onUnmounted, ref } from "vue";
import { useAuthStore } from "~/stores/auth.store";
import { useInvalidate } from "~/queries/invalidate";
import { useReauthentication } from "~/composable/reauthentication";
import * as workspacesApi from "~/services/workspaces.api";
import * as projectsApi from "~/services/projects.api";
import * as tokensApi from "~/services/tokens.api";
import { ApiError } from "~/services/http.client";
import type { Workspace } from "~/services/workspaces.api";
import type { Project } from "~/services/projects.api";
import type {
  CreatedWorkspaceTokenResponse,
  WorkspaceToken,
} from "~/services/tokens.api";
import { describeExpiry } from "~/pages/Projects/components/TokensPanel.controller";
import { formatRelativeTime } from "~/utils/format";
import { copyText } from "~/utils/clipboard";

export interface WorkspaceTokenRow {
  token: WorkspaceToken;
  lastUsed: string;
  expires: string;
  expiresTone: "default" | "warn" | "crit";
  active: boolean;
}

/**
 * Mirrors `app/src/modules/workspaces/mod.rs::validate_root`.
 * Accepts POSIX (`/path`) and Windows (`C:/path` or `C:\path`) absolute paths
 * without `.` or `..` segments or control characters.
 */
export function isValidWorkspaceRoot(value: string): boolean {
  const path = value.replace(/\\/g, "/");
  const windowsDrive =
    path.length >= 3 &&
    /^[A-Za-z]$/.test(path[0]!) &&
    path[1] === ":" &&
    path[2] === "/";
  const absolute = path.startsWith("/") || windowsDrive;
  if (
    !absolute ||
    path.length > 4096 ||
    /[\u0000-\u001f\u007f]/.test(path) ||
    path.split("/").some((part) => part === "." || part === "..")
  ) {
    return false;
  }
  return true;
}

function isAbortError(cause: unknown): boolean {
  return cause instanceof DOMException && cause.name === "AbortError";
}

export function useWorkspacesController() {
  const auth = useAuthStore();
  const invalidate = useInvalidate();
  const { runWithReauth } = useReauthentication();

  const canManage = computed(() => auth.can("projects.create"));

  const workspaces = ref<Workspace[] | null>(null);
  const projects = ref<Project[]>([]);
  const loading = ref(true);
  const loadError = ref<string | null>(null);
  const filter = ref("");
  const selectedId = ref<string | null>(null);

  // Create / edit workspace dialog state
  const dialogOpen = ref(false);
  const editing = ref<Workspace | null>(null);
  const savingWorkspace = ref(false);
  const workspaceFormError = ref<string | null>(null);

  // Delete workspace confirmation state
  const deleting = ref<Workspace | null>(null);
  const deleteBusy = ref(false);
  const deleteError = ref<string | null>(null);

  // Workspace runner token state
  const tokens = ref<WorkspaceToken[] | null>(null);
  const tokensLoading = ref(false);
  const tokensError = ref<string | null>(null);
  const tokenFilter = ref("");
  const tokenActionError = ref<string | null>(null);
  const copiedTokenId = ref<string | null>(null);

  // Create token dialog state
  const tokenDialogOpen = ref(false);
  const creatingToken = ref(false);
  const tokenCreateError = ref<string | null>(null);
  const createdToken = ref<CreatedWorkspaceTokenResponse | null>(null);

  // Revoke token confirmation state
  const revokeTarget = ref<WorkspaceToken | null>(null);
  const revokeLoading = ref(false);
  const revokeError = ref<string | null>(null);

  const now = ref(Date.now());
  const clock = setInterval(() => {
    now.value = Date.now();
  }, 60_000);

  let copyTimer: ReturnType<typeof setTimeout> | null = null;
  let tokensRequestId = 0;

  onUnmounted(() => {
    clearInterval(clock);
    if (copyTimer) clearTimeout(copyTimer);
    createdToken.value = null;
  });

  const projectsByWorkspace = computed(() => {
    const map = new Map<string, Project[]>();
    for (const project of projects.value) {
      if (!project.workspaceId) continue;
      const list = map.get(project.workspaceId);
      if (list) list.push(project);
      else map.set(project.workspaceId, [project]);
    }
    return map;
  });

  const filteredWorkspaces = computed(() => {
    if (!workspaces.value) return [];
    const query = filter.value.trim().toLowerCase();
    if (!query) return workspaces.value;
    return workspaces.value.filter(
      (item) =>
        item.name.toLowerCase().includes(query) ||
        item.rootPath.toLowerCase().includes(query),
    );
  });

  const selected = computed(
    () =>
      workspaces.value?.find((item) => item.id === selectedId.value) ?? null,
  );

  const selectedProjects = computed(() =>
    selected.value ? (projectsByWorkspace.value.get(selected.value.id) ?? []) : [],
  );

  const tokenRows = computed<WorkspaceTokenRow[] | null>(() => {
    if (tokens.value === null) return null;
    const query = tokenFilter.value.trim().toLowerCase();
    return tokens.value
      .filter((token) => token.name.toLowerCase().includes(query))
      .map((token) => ({
        token,
        lastUsed: token.lastUsedAt
          ? formatRelativeTime(token.lastUsedAt)
          : "Never",
        ...describeExpiry(token, now.value),
      }));
  });

  function projectsFor(workspaceId: string): Project[] {
    return projectsByWorkspace.value.get(workspaceId) ?? [];
  }

  async function loadTokens(): Promise<void> {
    const target = selectedId.value;
    const requestId = ++tokensRequestId;
    if (!target || !canManage.value) {
      tokens.value = null;
      tokensLoading.value = false;
      tokensError.value = null;
      return;
    }
    tokensLoading.value = true;
    tokensError.value = null;
    try {
      const list = await tokensApi.listWorkspaceTokens(target);
      if (requestId !== tokensRequestId) return;
      tokens.value = list;
    } catch {
      if (requestId !== tokensRequestId) return;
      tokens.value = null;
      tokensError.value = "Could not load workspace runner tokens.";
    } finally {
      if (requestId === tokensRequestId) tokensLoading.value = false;
    }
  }

  async function load(): Promise<void> {
    loading.value = workspaces.value === null;
    loadError.value = null;
    try {
      const [wsResult, projResult] = await Promise.allSettled([
        workspacesApi.listWorkspaces(),
        projectsApi.listProjects(),
      ]);
      if (wsResult.status === "rejected") {
        throw wsResult.reason;
      }
      workspaces.value = wsResult.value;
      if (projResult.status === "fulfilled") {
        projects.value = projResult.value;
      }
      if (
        !selectedId.value ||
        !workspaces.value.some((item) => item.id === selectedId.value)
      ) {
        selectedId.value = workspaces.value[0]?.id ?? null;
      }
      await loadTokens();
    } catch {
      loadError.value = "Could not load workspaces.";
    } finally {
      loading.value = false;
    }
  }

  function selectWorkspace(id: string): void {
    if (selectedId.value === id) return;
    selectedId.value = id;
    tokenFilter.value = "";
    tokenActionError.value = null;
    tokens.value = null;
    void loadTokens();
  }

  function openCreate(): void {
    editing.value = null;
    workspaceFormError.value = null;
    dialogOpen.value = true;
  }

  function openEdit(workspace: Workspace): void {
    editing.value = workspace;
    workspaceFormError.value = null;
    dialogOpen.value = true;
  }

  function closeDialog(): void {
    if (savingWorkspace.value) return;
    dialogOpen.value = false;
  }

  async function saveWorkspace(input: {
    name: string;
    rootPath: string;
  }): Promise<void> {
    if (!canManage.value) return;
    savingWorkspace.value = true;
    workspaceFormError.value = null;
    try {
      if (editing.value) {
        await workspacesApi.updateWorkspace(editing.value.id, input);
        selectedId.value = editing.value.id;
      } else {
        const created = await workspacesApi.createWorkspace(input);
        selectedId.value = created.id;
      }
      dialogOpen.value = false;
      await invalidate.projectTreeChanged();
      await load();
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        workspaceFormError.value = "A workspace with this name already exists.";
      } else if (cause instanceof ApiError && cause.status === 400) {
        workspaceFormError.value =
          cause.message || "Check the workspace name and root path.";
      } else {
        workspaceFormError.value = editing.value
          ? "Could not update the workspace."
          : "Could not create the workspace.";
      }
    } finally {
      savingWorkspace.value = false;
    }
  }

  function askDelete(workspace: Workspace): void {
    deleting.value = workspace;
    deleteError.value = null;
  }

  function cancelDelete(): void {
    if (deleteBusy.value) return;
    deleting.value = null;
    deleteError.value = null;
  }

  async function confirmDeleteWorkspace(): Promise<void> {
    const target = deleting.value;
    if (!target || !canManage.value) return;
    deleteBusy.value = true;
    deleteError.value = null;
    try {
      await workspacesApi.deleteWorkspace(target.id);
      deleting.value = null;
      if (selectedId.value === target.id) {
        selectedId.value = null;
      }
      await invalidate.projectTreeChanged();
      await load();
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        deleteError.value =
          "Move this workspace's projects before deleting it.";
      } else {
        deleteError.value = "Could not delete the workspace.";
      }
    } finally {
      deleteBusy.value = false;
    }
  }

  function openCreateToken(): void {
    tokenCreateError.value = null;
    tokenActionError.value = null;
    tokenDialogOpen.value = true;
  }

  function closeCreateToken(): void {
    if (creatingToken.value) return;
    tokenDialogOpen.value = false;
  }

  async function createToken(input: {
    name: string;
    expiresIn: string;
  }): Promise<void> {
    const target = selectedId.value;
    if (!target || !canManage.value) return;
    creatingToken.value = true;
    tokenCreateError.value = null;
    tokenActionError.value = null;
    try {
      await runWithReauth(async () => {
        createdToken.value = await tokensApi.createWorkspaceToken(target, {
          name: input.name,
          role: "workspace",
          expiresIn: input.expiresIn,
        });
      });
      tokenDialogOpen.value = false;
      await loadTokens();
    } catch (cause) {
      if (selectedId.value !== target) return;
      if (isAbortError(cause)) return;
      if (cause instanceof ApiError && cause.status === 409) {
        tokenCreateError.value =
          "A live token already has this name. Revoke it or pick another name.";
      } else {
        tokenCreateError.value = "Could not create the workspace token.";
      }
    } finally {
      creatingToken.value = false;
    }
  }

  function acknowledgeCreated(): void {
    createdToken.value = null;
  }

  function askRevoke(token: WorkspaceToken): void {
    revokeTarget.value = token;
    revokeError.value = null;
  }

  function cancelRevoke(): void {
    if (revokeLoading.value) return;
    revokeTarget.value = null;
    revokeError.value = null;
  }

  async function confirmRevoke(): Promise<void> {
    const target = revokeTarget.value;
    if (!target || !canManage.value) return;
    revokeLoading.value = true;
    revokeError.value = null;
    tokenActionError.value = null;
    try {
      await runWithReauth(async () => {
        await tokensApi.revokeToken(target.id);
      });
      revokeTarget.value = null;
      await loadTokens();
    } catch (cause) {
      if (isAbortError(cause)) return;
      revokeError.value = "Could not revoke the token.";
    } finally {
      revokeLoading.value = false;
    }
  }

  async function copyTokenName(token: WorkspaceToken): Promise<void> {
    if (!(await copyText(token.name))) return;
    copiedTokenId.value = token.id;
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      if (copiedTokenId.value === token.id) copiedTokenId.value = null;
    }, 2000);
  }

  onMounted(load);

  return {
    canManage,
    workspaces,
    loading,
    loadError,
    filter,
    filteredWorkspaces,
    selectedId,
    selected,
    selectedProjects,
    projectsFor,
    dialogOpen,
    editing,
    savingWorkspace,
    workspaceFormError,
    deleting,
    deleteBusy,
    deleteError,
    tokens,
    tokenRows,
    tokensLoading,
    tokensError,
    tokenFilter,
    tokenActionError,
    copiedTokenId,
    tokenDialogOpen,
    creatingToken,
    tokenCreateError,
    createdToken,
    revokeTarget,
    revokeLoading,
    revokeError,
    load,
    selectWorkspace,
    openCreate,
    openEdit,
    closeDialog,
    saveWorkspace,
    askDelete,
    cancelDelete,
    confirmDeleteWorkspace,
    openCreateToken,
    closeCreateToken,
    createToken,
    acknowledgeCreated,
    askRevoke,
    cancelRevoke,
    confirmRevoke,
    copyTokenName,
  };
}
