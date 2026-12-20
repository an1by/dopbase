<script setup lang="ts">
import { ref, watch } from "vue";
import {
  DbAlert,
  DbButton,
  DbCheckbox,
  DbExpand,
  DbModal,
} from "~/components/ui";
import { errorMessage, isAbortError } from "~/services/api-errors";
import { DownloadIcon } from "~/assets/icons";

/**
 * ExportSecretsDialog — downloads the environment's secrets as a `.env`
 * file. Requires recent password authentication. The 403 reauth challenge
 * is handled by the global reauthentication dialog.
 */
const props = defineProps<{
  open: boolean;
  environmentName: string;
  projectName: string;
  /** Builds the file. `resolve` asks for references filled in. */
  action: (
    signal: AbortSignal,
    options: { resolve: boolean },
  ) => Promise<string>;
  /** Whether the server fills in `${KEY}` references. */
  references?: boolean;
}>();

const emit = defineEmits<{ close: []; exported: [] }>();

const working = ref(false);
const error = ref<string | null>(null);
/** Write `${KEY}` as stored instead of the values apps get. */
const keepReferences = ref(false);
let operation = new AbortController();

watch(
  () => props.open,
  (open) => {
    if (open) {
      operation.abort();
      operation = new AbortController();
      working.value = false;
      error.value = null;
      keepReferences.value = false;
    } else {
      operation.abort();
    }
  },
);

function download(content: string, fileName: string): void {
  const blob = new Blob([content], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

async function confirmExport(): Promise<void> {
  const target = {
    environmentName: props.environmentName,
    projectName: props.projectName,
  };
  const signal = operation.signal;
  working.value = true;
  error.value = null;
  try {
    const content = await props.action(signal, {
      resolve: props.references === true && !keepReferences.value,
    });
    if (signal.aborted) return;
    download(content, `${target.projectName}_${target.environmentName}.env`);
    if (signal.aborted) return;
    emit("exported");
    emit("close");
  } catch (cause) {
    if (isAbortError(cause) || signal.aborted) return;
    error.value = errorMessage(cause, "The export failed. Try again.");
  } finally {
    working.value = false;
  }
}
</script>

<template>
  <DbModal
    :open="open"
    title="Export secrets"
    size="sm"
    @close="!working && emit('close')">
    <div class="flex flex-col gap-4">
      <div class="flex items-start gap-3">
        <div
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-warn/30 bg-warn/10 text-warn">
          <DownloadIcon class="h-4 w-4" />
        </div>
        <p class="text-sm text-ink">
          Downloads every secret in
          <span class="font-mono text-xs text-ink-strong">
            {{ projectName }}/{{ environmentName }}
          </span>
          as plaintext <code class="font-mono text-xs">.env</code>. The download
          is not encrypted — handle the file carefully.
        </p>
      </div>
      <div v-if="references" class="flex flex-col gap-1">
        <DbCheckbox
          v-model="keepReferences"
          label="Keep references"
          :disabled="working"
          data-testid="export-keep-references" />
        <p class="pl-7 text-xs text-ink-muted">
          Write <span class="font-mono">${KEY}</span> as stored instead of the
          values apps get.
        </p>
      </div>
      <DbExpand gap="1rem">
        <DbAlert v-if="error">{{ error }}</DbAlert>
      </DbExpand>
      <div class="flex items-center justify-end gap-2">
        <DbButton variant="ghost" :disabled="working" @click="emit('close')">
          Cancel
        </DbButton>
        <DbButton variant="primary" :loading="working" @click="confirmExport">
          Download .env
        </DbButton>
      </div>
    </div>
  </DbModal>
</template>
