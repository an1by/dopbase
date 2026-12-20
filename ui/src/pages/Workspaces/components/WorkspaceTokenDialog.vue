<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  DbAlert,
  DbButton,
  DbExpand,
  DbInput,
  DbModal,
  DbRadioCard,
  DbSegment,
  DbSelect,
} from "~/components/ui";
import { InfoIcon } from "~/assets/icons";
import { formatDate } from "~/utils/format";
import { isValidSlug } from "~/utils/validation";
import {
  RUNNER_TOKEN_DEFAULT_EXPIRY,
  RUNNER_TOKEN_MAX_DAYS,
  expiryDate,
  runnerTokenExpiryPresets,
  tokenExpiresIn,
  tokenExpiryUnits,
} from "~/utils/token-expiry";

/** WorkspaceTokenDialog — create a workspace-scoped `dbw_` runner token. */
const props = withDefaults(
  defineProps<{
    open: boolean;
    workspaceName: string;
    creating?: boolean;
    error?: string | null;
  }>(),
  { creating: false, error: null },
);

const emit = defineEmits<{
  close: [];
  submit: [payload: { name: string; expiresIn: string }];
}>();

const name = ref("");
const expiryChoice = ref(RUNNER_TOKEN_DEFAULT_EXPIRY);
const customAmount = ref("");
const customUnit = ref("d");
const nameError = ref<string | null>(null);
const expiryError = ref<string | null>(null);

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    name.value = "";
    expiryChoice.value = RUNNER_TOKEN_DEFAULT_EXPIRY;
    customAmount.value = "";
    customUnit.value = "d";
    nameError.value = null;
    expiryError.value = null;
  },
  { immediate: true },
);

const createSummary = computed(() => {
  const tokenLabel = name.value.trim() || "This token";
  let until: Date | null = null;
  try {
    until = expiryDate(
      tokenExpiresIn(
        expiryChoice.value,
        customAmount.value,
        customUnit.value,
        RUNNER_TOKEN_MAX_DAYS,
      ),
    );
  } catch {
    return `${tokenLabel} can read every project in ${props.workspaceName}.`;
  }
  return until
    ? `${tokenLabel} can read every project in ${props.workspaceName} until ${formatDate(until.toISOString())}.`
    : `${tokenLabel} can read every project in ${props.workspaceName}.`;
});

function handleSubmit(): void {
  const trimmedName = name.value.trim();
  nameError.value = null;
  expiryError.value = null;

  if (!trimmedName || !isValidSlug(trimmedName)) {
    nameError.value =
      "Use lowercase letters, numbers and single hyphens, starting with a letter. 63 characters at most.";
    return;
  }

  let expiresIn: string;
  try {
    expiresIn = tokenExpiresIn(
      expiryChoice.value,
      customAmount.value,
      customUnit.value,
      RUNNER_TOKEN_MAX_DAYS,
    );
  } catch (err) {
    expiryError.value =
      err instanceof Error ? err.message : "Enter a valid expiry.";
    return;
  }

  emit("submit", { name: trimmedName, expiresIn });
}
</script>

<template>
  <DbModal
    :open="open"
    title="New workspace runner token"
    size="xl"
    @close="!creating && emit('close')">
    <form
      id="new-workspace-token"
      class="flex flex-col gap-4"
      novalidate
      data-testid="workspace-token-dialog"
      @submit.prevent="handleSubmit">
      <div class="grid gap-4 sm:grid-cols-2 sm:items-start">
        <DbInput
          v-model="name"
          label="Name"
          name="workspaceTokenName"
          placeholder="ci-runner"
          mono
          :error="nameError"
          hint="Required. Lowercase letters, numbers and hyphens."
          @input="nameError = null" />
        <DbInput
          :model-value="workspaceName"
          label="Workspace"
          name="workspaceTokenScope"
          mono
          readonly
          :title="workspaceName" />
      </div>
      <div class="flex flex-col gap-1.5">
        <p class="text-sm text-ink-muted">Can</p>
        <DbRadioCard
          name="workspace-token-can"
          value="read"
          checked
          label="Read workspace projects"
          description="Workspace runner tokens read secrets from every project placed in this workspace. They can't change values or reach other workspaces." />
      </div>
      <div class="flex flex-col gap-1.5">
        <p class="text-sm text-ink-muted">Expires</p>
        <DbSegment
          v-model="expiryChoice"
          class="self-start"
          :options="runnerTokenExpiryPresets"
          label="Expires" />
      </div>
      <DbExpand gap="1rem">
        <div v-if="expiryChoice === 'custom'" class="grid grid-cols-2 gap-2">
          <DbInput
            v-model="customAmount"
            label="Duration"
            type="number"
            :min="1"
            :max="
              customUnit === 'h'
                ? RUNNER_TOKEN_MAX_DAYS * 24
                : RUNNER_TOKEN_MAX_DAYS
            "
            :step="1"
            :error="expiryError"
            @input="expiryError = null" />
          <DbSelect
            v-model="customUnit"
            label="Unit"
            :options="tokenExpiryUnits" />
        </div>
      </DbExpand>
      <p
        class="flex items-start gap-2.5 rounded-control bg-raised px-3.5 py-3 text-sm text-ink"
        data-testid="workspace-token-summary">
        <InfoIcon class="mt-0.5 h-4 w-4 shrink-0 text-accent-strong" />
        {{ createSummary }}
      </p>
      <DbExpand gap="1rem">
        <DbAlert v-if="error">{{ error }}</DbAlert>
      </DbExpand>
    </form>
    <template #footer>
      <DbButton variant="ghost" :disabled="creating" @click="emit('close')">
        Cancel
      </DbButton>
      <DbButton
        variant="primary"
        type="submit"
        form="new-workspace-token"
        :loading="creating"
        data-testid="workspace-token-submit">
        Create token
      </DbButton>
    </template>
  </DbModal>
</template>
