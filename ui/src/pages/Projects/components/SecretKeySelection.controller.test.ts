import { computed, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SecretMetadata } from "~/services";
import { mountController } from "~/tests/mount-controller";
import { copyText } from "~/utils/clipboard";
import {
  COPIED_FOR,
  COPY_BLOCKED,
  useSecretKeySelection,
} from "./SecretKeySelection.controller";

vi.mock("~/utils/clipboard", () => ({ copyText: vi.fn() }));

const LONG_KEY = "THIS_IS_PAYMENT_SECRETS_LONG_ITS_NOT_FIT_ON_TABLE_WIDTH";

function secret(key: string): SecretMetadata {
  return {
    key,
    version: 1,
    createdAt: "2026-11-01T00:00:00Z",
    updatedAt: "2026-11-01T00:00:00Z",
  } as SecretMetadata;
}

function setup(keys = ["DATABASE_URL", "REDIS_URL", "STRIPE_KEY"]) {
  const secrets = ref<SecretMetadata[] | null>(keys.map(secret));
  const filter = ref("");
  const visible = computed(
    () =>
      secrets.value?.filter((item) => item.key.includes(filter.value)) ?? null,
  );
  const scope = ref("env_prod");
  const onCopyError = vi.fn();
  const { controller } = mountController(() =>
    useSecretKeySelection({ visible, scope, onCopyError }),
  );
  return { c: controller, secrets, filter, scope, onCopyError };
}

beforeEach(() => {
  vi.mocked(copyText).mockReset().mockResolvedValue(true);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useSecretKeySelection", () => {
  it("starts with nothing picked", () => {
    const { c } = setup();
    expect(c.selectedKeys.value).toEqual([]);
    expect(c.allVisibleSelected.value).toBe(false);
    expect(c.someVisibleSelected.value).toBe(false);
  });

  it("picks and drops single rows", () => {
    const { c } = setup();
    c.setSelected("REDIS_URL", true);
    expect(c.isSelected("REDIS_URL")).toBe(true);
    expect(c.someVisibleSelected.value).toBe(true);

    c.setSelected("REDIS_URL", false);
    expect(c.isSelected("REDIS_URL")).toBe(false);
    expect(c.selectedKeys.value).toEqual([]);
  });

  it("keeps the picked keys in table order, not click order", () => {
    const { c } = setup();
    c.setSelected("STRIPE_KEY", true);
    c.setSelected("DATABASE_URL", true);
    expect(c.selectedKeys.value).toEqual(["DATABASE_URL", "STRIPE_KEY"]);
  });

  it("selects every row, then clears them all from the header box", () => {
    const { c } = setup();
    c.toggleAllVisible();
    expect(c.allVisibleSelected.value).toBe(true);
    expect(c.someVisibleSelected.value).toBe(false);
    expect(c.selectedKeys.value).toHaveLength(3);

    c.toggleAllVisible();
    expect(c.selectedKeys.value).toEqual([]);
  });

  it("selects only the rows the filter shows", async () => {
    const { c, filter } = setup();
    filter.value = "_URL";
    await nextTick();
    c.toggleAllVisible();

    expect(c.selectedKeys.value).toEqual(["DATABASE_URL", "REDIS_URL"]);
    expect(c.allVisibleSelected.value).toBe(true);

    // Clearing the filter shows a row that isn't picked.
    filter.value = "";
    await nextTick();
    expect(c.allVisibleSelected.value).toBe(false);
    expect(c.someVisibleSelected.value).toBe(true);
  });

  it("unticks keys the filter hides, so the count matches the screen", async () => {
    const { c, filter } = setup();
    c.setSelected("STRIPE_KEY", true);
    c.setSelected("DATABASE_URL", true);
    filter.value = "_URL";
    await nextTick();

    expect(c.selectedKeys.value).toEqual(["DATABASE_URL"]);
    // Showing STRIPE_KEY again doesn't tick it again.
    filter.value = "";
    await nextTick();
    expect(c.isSelected("STRIPE_KEY")).toBe(false);
    expect(c.selectedKeys.value).toEqual(["DATABASE_URL"]);
  });

  it("doesn't tick a deleted key that is added back", async () => {
    const { c, secrets } = setup();
    c.setSelected("REDIS_URL", true);
    secrets.value = [secret("DATABASE_URL"), secret("STRIPE_KEY")];
    await nextTick();
    secrets.value = ["DATABASE_URL", "REDIS_URL", "STRIPE_KEY"].map(secret);
    await nextTick();

    expect(c.isSelected("REDIS_URL")).toBe(false);
    expect(c.selectedKeys.value).toEqual([]);
  });

  it("treats a table that isn't loaded as having no rows", async () => {
    const { c, secrets } = setup();
    c.toggleAllVisible();
    secrets.value = null;
    await nextTick();

    expect(c.selectedKeys.value).toEqual([]);
    expect(c.allVisibleSelected.value).toBe(false);
    expect(c.someVisibleSelected.value).toBe(false);
  });

  it("drops the Copied label once the selection changes", async () => {
    const { c } = setup();
    c.setSelected("REDIS_URL", true);
    await c.copySelectedNames();
    expect(c.copiedCount.value).toBe(1);

    c.setSelected("STRIPE_KEY", true);
    await nextTick();
    expect(c.copiedCount.value).toBeNull();
  });

  it("restarts the confirmation when the same thing is copied twice", async () => {
    vi.useFakeTimers();
    const { c } = setup();
    c.setSelected("REDIS_URL", true);
    await c.copySelectedNames();
    await c.copyKeyName("REDIS_URL");
    vi.advanceTimersByTime(COPIED_FOR - 500);
    await c.copySelectedNames();
    await c.copyKeyName("REDIS_URL");
    vi.advanceTimersByTime(COPIED_FOR - 500);

    // Still showing: each copy restarts its own countdown.
    expect(c.copiedCount.value).toBe(1);
    expect(c.copiedName.value).toBe("REDIS_URL");
  });

  it("clears the confirmation when the table shows another environment", async () => {
    const { c, scope } = setup();
    c.setSelected("REDIS_URL", true);
    await c.copySelectedNames();
    await c.copyKeyName("REDIS_URL");
    scope.value = "env_staging";
    await nextTick();

    expect(c.copiedCount.value).toBeNull();
    expect(c.copiedName.value).toBeNull();
  });

  it("starts over in another environment", async () => {
    const { c, scope } = setup();
    c.toggleAllVisible();
    scope.value = "env_staging";
    await nextTick();
    expect(c.selectedKeys.value).toEqual([]);
  });

  it("copies the picked names one per line", async () => {
    vi.useFakeTimers();
    const { c } = setup();
    c.setSelected("STRIPE_KEY", true);
    c.setSelected("DATABASE_URL", true);
    await c.copySelectedNames();

    expect(copyText).toHaveBeenCalledWith("DATABASE_URL\nSTRIPE_KEY");
    expect(c.copiedCount.value).toBe(2);

    vi.advanceTimersByTime(COPIED_FOR);
    expect(c.copiedCount.value).toBeNull();
  });

  it("copies nothing when no row is picked", async () => {
    const { c } = setup();
    await c.copySelectedNames();
    expect(copyText).not.toHaveBeenCalled();
  });

  it("copies one row's key name exactly", async () => {
    vi.useFakeTimers();
    const { c } = setup([LONG_KEY]);
    await c.copyKeyName(LONG_KEY);

    expect(copyText).toHaveBeenCalledWith(LONG_KEY);
    expect(c.copiedName.value).toBe(LONG_KEY);

    vi.advanceTimersByTime(COPIED_FOR);
    expect(c.copiedName.value).toBeNull();
  });

  it("reports a blocked clipboard and shows no confirmation", async () => {
    vi.mocked(copyText).mockResolvedValue(false);
    const { c, onCopyError } = setup();
    c.toggleAllVisible();
    await c.copySelectedNames();
    await c.copyKeyName("REDIS_URL");

    expect(onCopyError).toHaveBeenCalledTimes(2);
    expect(onCopyError).toHaveBeenCalledWith(COPY_BLOCKED);
    expect(c.copiedCount.value).toBeNull();
    expect(c.copiedName.value).toBeNull();
  });
});
