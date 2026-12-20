import { afterEach, describe, expect, it } from "vitest";
import { pendingRoute } from "~/navigation/progress";
import { useAuthStore } from "~/stores/auth.store";
import { router } from "./router";

describe("router navigation progress", () => {
  afterEach(() => {
    pendingRoute.value = null;
  });

  it("marks the navigation before the guard asks the server who is signed in", async () => {
    const auth = useAuthStore();
    // The guard's first request never answers, as over a very slow
    // network, so the navigation stays parked in the guard.
    auth.loadBootstrapStatus = () => new Promise(() => {});

    void router.push("/projects");
    await new Promise((resolve) => setTimeout(resolve));

    expect(auth.bootstrapState).toBe("unknown");
    expect(pendingRoute.value?.fullPath).toBe("/projects");
  });
});
