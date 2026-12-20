<script setup lang="ts">
import { FileIcon } from "~/assets/icons";
import { DbBadge, DbSpinner } from "~/components/ui";
import type { SecretFile } from "~/services/secrets.api";
import { formatBytes } from "~/utils/format";

/**
 * SecretFileChip — what a file secret shows where a value would be: a file
 * icon, the filename, its size, and a `base64` badge when the file is
 * binary. Never shows content. With `loading`, a spinner takes the icon's
 * place, so the filename keeps its width. Presentation-only.
 */
defineProps<{
  file: Pick<SecretFile, "name" | "encoding" | "size">;
  /** Whether the file's content is on its way. */
  loading?: boolean;
}>();
</script>

<template>
  <span
    class="inline-flex min-w-0 max-w-full items-center gap-2"
    data-testid="secret-file-chip">
    <DbSpinner
      v-if="loading"
      class="h-4 w-4 shrink-0 text-ink-muted"
      data-testid="secret-revealing" />
    <FileIcon
      v-else
      class="h-4 w-4 shrink-0 text-ink-muted"
      aria-hidden="true" />
    <span
      class="min-w-0 truncate font-mono text-[13px] leading-[22px] text-ink"
      :title="file.name">
      {{ file.name }}
    </span>
    <span class="shrink-0 whitespace-nowrap text-[13px] text-ink-muted">
      {{ formatBytes(file.size) }}
    </span>
    <DbBadge v-if="file.encoding === 'base64'" class="shrink-0">base64</DbBadge>
  </span>
</template>
