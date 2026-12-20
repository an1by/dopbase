<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import {
  DbAlert,
  DbButton,
  DbExpand,
  DbInput,
  DbSelect,
} from "~/components/ui";
import { useAuthStore } from "~/stores/auth.store";
import { useInvalidate } from "~/queries/invalidate";
import * as workspacesApi from "~/services/workspaces.api";
import { setProjectLocation } from "~/services/projects.api";
import type { Project } from "~/services/projects.api";
import type { Workspace } from "~/services/workspaces.api";

const props = defineProps<{ project: Project | null }>();

const auth = useAuthStore();
const invalidate = useInvalidate();

const workspaces = ref<Workspace[]>([]);
const workspaceId = ref("");
const relativePath = ref(".");
const initialWorkspaceId = ref("");
const initialRelativePath = ref(".");
const error = ref<string | null>(null);
const saving = ref(false);
const saved = ref(false);

const workspaceOptions = computed(() =>
  workspaces.value.map((item) => ({
    value: item.id,
    label: item.name,
  })),
);

const changed = computed(
  () =>
    workspaceId.value !== initialWorkspaceId.value ||
    (relativePath.value.trim() || ".") !== initialRelativePath.value,
);

async function load(): Promise<void> {
  if (!auth.can("projects.create")) return;
  error.value = null;
  saved.value = false;
  try {
    workspaces.value = await workspacesApi.listWorkspaces();
    const nextWs = props.project?.workspaceId ?? workspaces.value[0]?.id ?? "";
    const nextPath = props.project?.relativePath ?? ".";
    workspaceId.value = nextWs;
    relativePath.value = nextPath;
    initialWorkspaceId.value = nextWs;
    initialRelativePath.value = nextPath;
  } catch {
    error.value = "Could not load workspaces.";
  }
}

async function save(): Promise<void> {
  if (!props.project || !changed.value) return;
  saving.value = true;
  error.value = null;
  saved.value = false;
  const nextPath = relativePath.value.trim() || ".";
  try {
    await setProjectLocation(
      props.project.id,
      workspaceId.value || null,
      nextPath,
    );
    initialWorkspaceId.value = workspaceId.value;
    initialRelativePath.value = nextPath;
    relativePath.value = nextPath;
    saved.value = true;
    await invalidate.projectTreeChanged();
  } catch {
    error.value = "Could not update the project directory.";
  } finally {
    saving.value = false;
  }
}

watch([workspaceId, relativePath], () => {
  if (saved.value) saved.value = false;
});

onMounted(load);
watch(() => props.project?.id, load);
</script>

<template>
  <section
    v-if="auth.can('projects.create')"
    class="rounded-card border border-line bg-panel p-4 sm:p-5"
    aria-labelledby="settings-workspace-location">
    <form class="flex flex-col gap-4" @submit.prevent="save">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            id="settings-workspace-location"
            class="text-[15px] font-semibold text-ink-strong">
            Workspace directory
          </h2>
          <p class="mt-0.5 text-sm text-ink-muted">
            Places this project inside a workspace so workspace runner tokens
            can read it.
          </p>
        </div>
        <DbButton
          variant="primary"
          type="submit"
          :disabled="!changed"
          :loading="saving">
          Save
        </DbButton>
      </div>

      <DbExpand gap="1rem">
        <DbAlert v-if="error">{{ error }}</DbAlert>
      </DbExpand>

      <div class="grid max-w-2xl gap-4 sm:grid-cols-2 sm:items-start">
        <DbSelect
          v-model="workspaceId"
          label="Workspace"
          :options="workspaceOptions"
          :disabled="workspaceOptions.length === 0" />
        <DbInput
          v-model="relativePath"
          label="Relative path"
          name="relativePath"
          placeholder="."
          mono
          hint="Use '.' for the workspace root." />
      </div>

      <p v-if="saved" class="text-xs text-ok">Saved.</p>
    </form>
  </section>
</template>
