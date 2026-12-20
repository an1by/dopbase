<script setup lang="ts">
import { ref } from "vue";
import SecretFileChip from "./SecretFileChip.vue";
import { UploadIcon } from "~/assets/icons";
import { DbButton, DbExpand } from "~/components/ui";
import { formatBytes } from "~/utils/format";
import {
  FileSecretError,
  MAX_BINARY_BYTES,
  MAX_VALUE_BYTES,
  ONE_FILE_MESSAGE,
  readSecretFile,
  type SecretFileDraft,
} from "~/utils/file-secret";

/**
 * SecretFileDrop — the upload box for one file secret, as tall as the value
 * textarea it stands in for. Drop a file on it or click it to pick one.
 * The file is read in the browser and nothing is sent until the form is
 * saved. A file that can't be stored says why and keeps the one already
 * chosen. Owns no form state: the parent holds the file.
 */
defineProps<{ file: SecretFileDraft | null }>();

const emit = defineEmits<{ "update:file": [file: SecretFileDraft | null] }>();

const fileInput = ref<HTMLInputElement | null>(null);
const fileError = ref<string | null>(null);
const dragging = ref(false);
const reading = ref(false);

const limits = `Text up to ${formatBytes(MAX_VALUE_BYTES)}, binary up to ${formatBytes(MAX_BINARY_BYTES)}.`;

async function take(files: FileList | null | undefined): Promise<void> {
  if (!files || files.length === 0) return;
  if (files.length > 1) {
    fileError.value = ONE_FILE_MESSAGE;
    return;
  }
  fileError.value = null;
  reading.value = true;
  try {
    emit("update:file", await readSecretFile(files[0]!));
  } catch (cause) {
    fileError.value =
      cause instanceof FileSecretError
        ? cause.message
        : "The file could not be read.";
  } finally {
    reading.value = false;
  }
}

async function onPick(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  await take(input.files);
  // The same file can be picked again after it was removed.
  input.value = "";
}

function onDrop(event: DragEvent): void {
  dragging.value = false;
  void take(event.dataTransfer?.files);
}

function removeFile(): void {
  fileError.value = null;
  emit("update:file", null);
}

/** Lets a parent hand over files dropped outside the box. */
defineExpose({ take });
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <!-- 166px is the value textarea at five rows, label included. -->
    <div
      class="flex min-h-[166px] flex-col items-center justify-center gap-2 rounded-control border px-4 py-4 text-center transition-colors"
      :class="[
        dragging
          ? 'border-accent bg-accent-soft'
          : file
            ? 'border-transparent bg-raised'
            : 'border-dashed border-line-strong bg-raised/40',
      ]"
      data-testid="secret-file-drop"
      @dragover.prevent="dragging = true"
      @dragleave.prevent="dragging = false"
      @drop.prevent.stop="onDrop">
      <template v-if="file">
        <SecretFileChip :file="file" />
        <p class="text-xs text-ink-muted" data-testid="secret-file-note">
          {{
            file.encoding === "base64"
              ? "Binary file. Stored as base64 text; your app or script decodes it."
              : "Text file. Stored exactly as it is."
          }}
        </p>
        <div class="flex flex-wrap items-center justify-center gap-2">
          <DbButton
            size="sm"
            :loading="reading"
            data-testid="secret-file-upload"
            @click="fileInput?.click()">
            <UploadIcon class="h-3.5 w-3.5" />
            Choose another file
          </DbButton>
          <DbButton size="sm" variant="ghost" @click="removeFile">
            Remove
          </DbButton>
        </div>
      </template>
      <template v-else>
        <UploadIcon class="h-5 w-5 text-ink-muted" aria-hidden="true" />
        <p class="text-sm text-ink">Drop a file here</p>
        <DbButton
          size="sm"
          :loading="reading"
          data-testid="secret-file-upload"
          @click="fileInput?.click()">
          Choose file
        </DbButton>
        <p class="text-xs text-ink-faint">{{ limits }}</p>
      </template>
      <input
        ref="fileInput"
        type="file"
        class="sr-only"
        tabindex="-1"
        aria-label="Upload a file"
        data-testid="secret-file-input"
        @change="onPick" />
    </div>
    <DbExpand gap="0.375rem">
      <p
        v-if="fileError"
        class="text-xs text-crit"
        role="alert"
        data-testid="secret-file-error">
        {{ fileError }}
      </p>
    </DbExpand>
  </div>
</template>
