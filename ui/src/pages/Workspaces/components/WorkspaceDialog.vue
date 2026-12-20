<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  DbAlert,
  DbButton,
  DbExpand,
  DbInput,
  DbModal,
} from "~/components/ui";
import { isValidSlug } from "~/utils/validation";
import { isValidWorkspaceRoot } from "~/pages/Workspaces/Workspaces.controller";
import type { Workspace } from "~/services/workspaces.api";

/** WorkspaceDialog — create a workspace or edit its name and root path. */
const props = withDefaults(
  defineProps<{
    open: boolean;
    editing?: Workspace | null;
    saving?: boolean;
    error?: string | null;
  }>(),
  { editing: null, saving: false, error: null },
);

const emit = defineEmits<{
  close: [];
  submit: [payload: { name: string; rootPath: string }];
}>();

const name = ref("");
const rootPath = ref("/workspace");
const nameError = ref<string | null>(null);
const rootPathError = ref<string | null>(null);

const isEdit = computed(() => props.editing !== null);
const title = computed(() =>
  isEdit.value ? "Edit workspace" : "New workspace",
);

watch(
  () => [props.open, props.editing] as const,
  ([open, editing]) => {
    if (!open) return;
    name.value = editing?.name ?? "";
    rootPath.value = editing?.rootPath ?? "/workspace";
    nameError.value = null;
    rootPathError.value = null;
  },
  { immediate: true },
);

function handleSubmit(): void {
  const trimmedName = name.value.trim();
  const trimmedRoot = rootPath.value.trim() || "/workspace";
  nameError.value = null;
  rootPathError.value = null;

  let valid = true;
  if (!trimmedName || !isValidSlug(trimmedName)) {
    nameError.value =
      "Use lowercase letters, numbers and single hyphens, starting with a letter. 63 characters at most.";
    valid = false;
  }
  if (!isValidWorkspaceRoot(trimmedRoot)) {
    rootPathError.value =
      "Use an absolute root path without '.' or '..' components.";
    valid = false;
  }
  if (!valid) return;

  emit("submit", { name: trimmedName, rootPath: trimmedRoot });
}
</script>

<template>
  <DbModal :open="open" :title="title" @close="!saving && emit('close')">
    <form
      id="workspace-dialog"
      class="flex flex-col gap-4"
      novalidate
      data-testid="workspace-dialog"
      @submit.prevent="handleSubmit">
      <DbInput
        v-model="name"
        label="Name"
        name="workspaceName"
        placeholder="acme"
        mono
        :error="nameError"
        hint="Lowercase letters, numbers and single hyphens, starting with a letter."
        @input="nameError = null" />
      <DbInput
        v-model="rootPath"
        label="Root path"
        name="workspaceRootPath"
        placeholder="/workspace"
        mono
        :error="rootPathError"
        hint="Absolute path used when mapping projects and Docker configs."
        @input="rootPathError = null" />
      <DbExpand gap="1rem">
        <DbAlert v-if="error">{{ error }}</DbAlert>
      </DbExpand>
    </form>
    <template #footer>
      <DbButton variant="ghost" :disabled="saving" @click="emit('close')">
        Cancel
      </DbButton>
      <DbButton
        variant="primary"
        type="submit"
        form="workspace-dialog"
        :loading="saving"
        data-testid="workspace-dialog-submit">
        {{ isEdit ? "Save" : "Create workspace" }}
      </DbButton>
    </template>
  </DbModal>
</template>
