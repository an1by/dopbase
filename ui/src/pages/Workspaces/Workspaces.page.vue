<script setup lang="ts">
import { computed } from "vue";
import { useWorkspacesController } from "./Workspaces.controller";
import WorkspaceDialog from "./components/WorkspaceDialog.vue";
import WorkspaceTokenDialog from "./components/WorkspaceTokenDialog.vue";
import { DashboardLayout } from "~/layouts";
import PageHeader from "~/components/app/PageHeader.vue";
import OneTimeTokenDialog from "~/components/app/OneTimeTokenDialog.vue";
import {
  DbAlert,
  DbBadge,
  DbButton,
  DbConfirmDialog,
  DbEmptyState,
  DbExpand,
  DbMenu,
  DbMenuItem,
  DbSearchField,
  DbSkeleton,
} from "~/components/ui";
import {
  CopyIcon,
  FolderIcon,
  KeyIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
  XIcon,
} from "~/assets/icons";
import { formatDate } from "~/utils/format";

const controller = useWorkspacesController();
const {
  canManage,
  workspaces,
  loading,
  loadError,
  filter,
  filteredWorkspaces,
  selectedId,
  selected,
  selectedProjects,
  dialogOpen,
  editing,
  savingWorkspace,
  workspaceFormError,
  deleting,
  deleteBusy,
  deleteError,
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
} = controller;

const createdUsage = computed(() =>
  createdToken.value && selected.value
    ? [
        `export DOPBASE_TOKEN=${createdToken.value.plaintextToken}`,
        `dopbase docker env --workspace ${selected.value.name}`,
      ].join("\n")
    : "",
);

const expiresClass: Record<string, string> = {
  default: "text-ink",
  warn: "text-warn",
  crit: "text-ink-faint",
};

function projectCountLabel(count: number): string {
  return count === 1 ? "1 project" : `${count} projects`;
}
</script>

<template>
  <DashboardLayout>
    <div class="page-width flex flex-col gap-5 py-6 lg:py-8">
      <PageHeader
        title="Workspaces"
        subtitle="Organize projects under shared root directories and issue workspace-scoped runner tokens.">
        <template v-if="canManage" #actions>
          <DbButton
            variant="primary"
            data-testid="new-workspace"
            @click="controller.openCreate">
            <PlusIcon class="h-4 w-4" />
            New workspace
          </DbButton>
        </template>
      </PageHeader>

      <DbSearchField
        v-model="filter"
        class="w-full sm:w-64"
        placeholder="Filter workspaces" />

      <DbExpand gap="1rem">
        <DbAlert v-if="loadError">{{ loadError }}</DbAlert>
      </DbExpand>

      <!-- Loading skeleton -->
      <div
        v-if="loading && !workspaces"
        class="overflow-hidden rounded-card border border-line bg-panel"
        data-testid="workspaces-skeleton">
        <div
          v-for="line in 3"
          :key="line"
          class="flex h-12 items-center gap-6 border-b border-line-soft px-4 last:border-b-0">
          <DbSkeleton class="h-4 w-32" />
          <DbSkeleton class="h-4 w-48" />
          <DbSkeleton class="ml-auto h-4 w-16" />
        </div>
      </div>

      <!-- Empty state -->
      <DbEmptyState
        v-else-if="workspaces && workspaces.length === 0"
        title="No workspaces yet"
        description="Create a workspace to group projects under one root directory and share a dbw_ runner token.">
        <template #icon>
          <FolderIcon class="h-5 w-5" />
        </template>
        <template v-if="canManage" #actions>
          <DbButton variant="primary" @click="controller.openCreate">
            <PlusIcon class="h-4 w-4" />
            New workspace
          </DbButton>
        </template>
      </DbEmptyState>

      <template v-else-if="workspaces">
        <!-- Table on wider screens -->
        <div
          class="hidden overflow-x-auto rounded-card border border-line bg-panel sm:block">
          <table
            class="min-w-full text-left text-sm"
            data-testid="workspaces-table">
            <thead>
              <tr class="border-b border-line-soft bg-raised/50">
                <th class="h-11 px-4 font-medium text-ink-muted">Workspace</th>
                <th class="h-11 px-4 font-medium text-ink-muted">Root path</th>
                <th class="h-11 px-4 font-medium text-ink-muted">Projects</th>
                <th class="h-11 w-12 px-2">
                  <span class="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="item in filteredWorkspaces"
                :key="item.id"
                class="cursor-pointer border-b border-line-soft transition-colors last:border-b-0"
                :class="
                  item.id === selectedId
                    ? 'bg-raised/70'
                    : 'hover:bg-raised/40'
                "
                data-testid="workspace-row"
                @click="controller.selectWorkspace(item.id)">
                <td class="h-14 px-4">
                  <div class="flex items-center gap-2">
                    <button
                      type="button"
                      class="truncate text-left font-medium text-ink-strong hover:underline focus:outline-none"
                      :aria-pressed="item.id === selectedId"
                      @click.stop="controller.selectWorkspace(item.id)">
                      {{ item.name }}
                    </button>
                    <DbBadge v-if="item.id === 'wsp_default'" tone="neutral">
                      Default
                    </DbBadge>
                  </div>
                </td>
                <td class="px-4 font-mono text-xs text-ink-muted">
                  {{ item.rootPath }}
                </td>
                <td class="px-4 text-ink-muted">
                  {{ projectCountLabel(controller.projectsFor(item.id).length) }}
                </td>
                <td class="px-2 text-right" @click.stop>
                  <DbMenu
                    v-if="canManage"
                    :label="`Actions for ${item.name}`">
                    <DbMenuItem @select="controller.openEdit(item)">
                      <template #icon><PencilIcon class="h-4 w-4" /></template>
                      Edit
                    </DbMenuItem>
                    <div class="my-0.5 h-px bg-line-soft" role="separator" />
                    <DbMenuItem
                      tone="danger"
                      @select="controller.askDelete(item)">
                      <template #icon><TrashIcon class="h-4 w-4" /></template>
                      Delete workspace
                    </DbMenuItem>
                  </DbMenu>
                </td>
              </tr>
            </tbody>
          </table>
          <p
            v-if="filteredWorkspaces.length === 0"
            class="px-4 py-6 text-center text-sm text-ink-muted">
            No workspaces match that filter.
          </p>
        </div>

        <!-- Cards on phones -->
        <ul
          class="flex flex-col gap-2 sm:hidden"
          data-testid="workspaces-cards">
          <li
            v-for="item in filteredWorkspaces"
            :key="item.id"
            class="rounded-card border p-3 transition-colors"
            :class="
              item.id === selectedId
                ? 'border-accent/50 bg-raised/70'
                : 'border-line bg-panel'
            ">
            <div class="flex items-start justify-between gap-2">
              <button
                type="button"
                class="flex min-w-0 flex-1 flex-col gap-1 text-left"
                @click="controller.selectWorkspace(item.id)">
                <span class="flex items-center gap-2">
                  <span class="truncate text-sm font-medium text-ink-strong">
                    {{ item.name }}
                  </span>
                  <DbBadge v-if="item.id === 'wsp_default'" tone="neutral">
                    Default
                  </DbBadge>
                </span>
                <span class="truncate font-mono text-xs text-ink-muted">
                  {{ item.rootPath }}
                </span>
                <span class="text-xs text-ink-muted">
                  {{ projectCountLabel(controller.projectsFor(item.id).length) }}
                </span>
              </button>
              <DbMenu v-if="canManage" :label="`Actions for ${item.name}`">
                <DbMenuItem @select="controller.openEdit(item)">
                  <template #icon><PencilIcon class="h-4 w-4" /></template>
                  Edit
                </DbMenuItem>
                <div class="my-0.5 h-px bg-line-soft" role="separator" />
                <DbMenuItem tone="danger" @select="controller.askDelete(item)">
                  <template #icon><TrashIcon class="h-4 w-4" /></template>
                  Delete workspace
                </DbMenuItem>
              </DbMenu>
            </div>
          </li>
        </ul>

        <!-- Selected workspace detail stack -->
        <div
          v-if="selected"
          class="flex flex-col gap-5"
          data-testid="workspace-detail">
          <!-- Overview & projects card -->
          <section class="rounded-card border border-line bg-panel p-4 sm:p-5">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <h2 class="text-[15px] font-semibold text-ink-strong">
                    {{ selected.name }}
                  </h2>
                  <DbBadge v-if="selected.id === 'wsp_default'" tone="neutral">
                    Default
                  </DbBadge>
                </div>
                <p class="mt-0.5 font-mono text-xs text-ink-muted">
                  {{ selected.rootPath }}
                </p>
              </div>
              <DbButton
                v-if="canManage"
                size="sm"
                variant="secondary"
                data-testid="workspace-edit"
                @click="controller.openEdit(selected)">
                <PencilIcon class="h-4 w-4" />
                Edit
              </DbButton>
            </div>

            <div class="mt-4">
              <h3 class="mb-2 text-xs font-medium text-ink-muted">Projects</h3>
              <ul
                v-if="selectedProjects.length > 0"
                class="flex flex-wrap gap-2">
                <li v-for="project in selectedProjects" :key="project.id">
                  <RouterLink
                    :to="{
                      name: 'ws-project',
                      params: {
                        workspaceSlug: selected.name,
                        projectRef: project.name,
                      },
                    }"
                    class="inline-flex items-center gap-2 rounded-control border border-line-soft bg-raised/50 px-3 py-1.5 text-sm text-ink transition-colors hover:bg-raised">
                    <FolderIcon class="h-4 w-4 shrink-0 text-ink-muted" />
                    <span class="font-mono text-ink-strong">
                      {{ project.name }}
                    </span>
                    <span
                      v-if="project.relativePath && project.relativePath !== '.'"
                      class="font-mono text-xs text-ink-muted">
                      {{ project.relativePath }}
                    </span>
                  </RouterLink>
                </li>
              </ul>
              <p v-else class="text-sm text-ink-muted">
                No projects in this workspace yet. Assign a project from its
                Settings tab.
              </p>
            </div>
          </section>

          <!-- Workspace runner tokens card -->
          <section
            v-if="canManage"
            class="flex flex-col gap-4 rounded-card border border-line bg-panel p-4 sm:p-5">
            <div>
              <h2 class="text-[15px] font-semibold text-ink-strong">
                Workspace runner tokens
              </h2>
              <p class="mt-0.5 text-sm text-ink-muted">
                <code class="font-mono text-xs text-ink">dbw_</code> tokens read
                secrets from every project in {{ selected.name }}. They can't
                change values or reach other workspaces.
              </p>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <DbSearchField
                v-model="tokenFilter"
                class="w-full sm:w-[232px]"
                placeholder="Filter tokens" />
              <DbButton
                class="ml-auto"
                variant="primary"
                data-testid="workspace-token-new"
                @click="controller.openCreateToken">
                <PlusIcon class="h-4 w-4" />
                New runner token
              </DbButton>
            </div>

            <DbExpand gap="1rem">
              <DbAlert v-if="tokenActionError && !tokenDialogOpen">
                {{ tokenActionError }}
              </DbAlert>
            </DbExpand>

            <div
              v-if="tokensLoading"
              class="overflow-hidden rounded-card border border-line bg-panel"
              data-testid="workspace-tokens-skeleton">
              <div
                v-for="i in 2"
                :key="i"
                class="flex h-11 items-center gap-6 border-b border-line-soft px-4 last:border-b-0">
                <DbSkeleton class="h-4 w-32" />
                <DbSkeleton class="h-4 w-16" />
                <DbSkeleton class="ml-auto h-4 w-24" />
              </div>
            </div>

            <DbAlert v-else-if="tokensError">{{ tokensError }}</DbAlert>

            <DbEmptyState
              v-else-if="
                tokenRows && tokenRows.length === 0 && !tokenFilter.trim()
              "
              title="No workspace runner tokens yet"
              description="Create a token for CI or Docker deployments that read all projects in this workspace.">
              <template #icon>
                <KeyIcon class="h-5 w-5" />
              </template>
            </DbEmptyState>

            <div
              v-else-if="tokenRows"
              class="overflow-x-auto rounded-card border border-line bg-panel">
              <table
                class="min-w-full text-left text-sm"
                data-testid="workspace-tokens-table">
                <thead>
                  <tr class="border-b border-line-soft bg-raised/50">
                    <th class="h-11 px-4 font-medium text-ink-muted">Name</th>
                    <th
                      class="hidden h-11 px-4 font-medium text-ink-muted md:table-cell">
                      Last used
                    </th>
                    <th class="h-11 px-4 font-medium text-ink-muted">
                      Expires
                    </th>
                    <th class="h-11 w-12 px-2">
                      <span class="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-if="tokenRows.length === 0">
                    <td
                      colspan="4"
                      class="px-4 py-8 text-center text-ink-muted">
                      No tokens match “{{ tokenFilter.trim() }}”.
                    </td>
                  </tr>
                  <tr
                    v-for="row in tokenRows"
                    :key="row.token.id"
                    class="border-b border-line-soft transition-colors last:border-b-0 hover:bg-raised"
                    data-testid="workspace-token-row">
                    <td class="h-11 w-full max-w-0 px-4 sm:w-[34%]">
                      <p
                        class="truncate font-mono text-sm"
                        :class="row.active ? 'text-ink-strong' : 'text-ink-faint'"
                        :title="row.token.name">
                        {{ row.token.name }}
                      </p>
                    </td>
                    <td
                      class="hidden h-11 whitespace-nowrap px-4 text-ink md:table-cell">
                      {{ row.lastUsed }}
                    </td>
                    <td
                      class="h-11 whitespace-nowrap px-4"
                      :class="expiresClass[row.expiresTone]">
                      {{
                        copiedTokenId === row.token.id
                          ? "Name copied"
                          : row.expires
                      }}
                    </td>
                    <td class="h-11 px-2 text-right">
                      <DbMenu :label="`Actions for ${row.token.name}`">
                        <DbMenuItem
                          @select="controller.copyTokenName(row.token)">
                          <template #icon><CopyIcon class="h-4 w-4" /></template>
                          Copy name
                        </DbMenuItem>
                        <template v-if="row.active">
                          <div
                            class="my-0.5 h-px bg-line-soft"
                            role="separator" />
                          <DbMenuItem
                            tone="danger"
                            @select="controller.askRevoke(row.token)">
                            <template #icon><XIcon class="h-4 w-4" /></template>
                            Revoke token
                          </DbMenuItem>
                        </template>
                      </DbMenu>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </template>
    </div>

    <WorkspaceDialog
      :open="dialogOpen"
      :editing="editing"
      :saving="savingWorkspace"
      :error="workspaceFormError"
      @close="controller.closeDialog"
      @submit="controller.saveWorkspace" />

    <WorkspaceTokenDialog
      :open="tokenDialogOpen"
      :workspace-name="selected?.name ?? ''"
      :creating="creatingToken"
      :error="tokenCreateError"
      @close="controller.closeCreateToken"
      @submit="controller.createToken" />

    <OneTimeTokenDialog
      :id="createdToken?.token.id ?? ''"
      :open="createdToken !== null"
      title="Copy your token"
      :name="createdToken?.token.name ?? ''"
      :token="createdToken?.plaintextToken ?? ''"
      :scope="selected?.name ?? ''"
      :expires="
        createdToken?.token.expiresAt
          ? formatDate(createdToken.token.expiresAt)
          : 'Never'
      "
      :usage="createdUsage"
      @acknowledge="controller.acknowledgeCreated" />

    <DbConfirmDialog
      :open="deleting !== null"
      :title="`Delete ${deleting?.name ?? 'workspace'}?`"
      :description="`This permanently deletes '${deleting?.name ?? 'the workspace'}' and its metadata. Move any projects out of it first.`"
      :confirm-word="deleting?.name"
      confirm-label="Delete workspace"
      :loading="deleteBusy"
      :error="deleteError"
      @confirm="controller.confirmDeleteWorkspace"
      @close="controller.cancelDelete" />

    <DbConfirmDialog
      :open="revokeTarget !== null"
      title="Revoke workspace runner token"
      :description="`Deployments using '${revokeTarget?.name}' lose access to ${selected?.name ?? 'this workspace'} right away.`"
      :confirm-word="revokeTarget?.name"
      confirm-label="Revoke token"
      :loading="revokeLoading"
      :error="revokeError"
      @confirm="controller.confirmRevoke"
      @close="controller.cancelRevoke" />
  </DashboardLayout>
</template>
