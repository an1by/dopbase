import { ApiClient } from "../harness/api.ts";
import { about, expect, step, test, useServer } from "../harness/index.ts";
import { expectOk } from "./support.ts";

const app = useServer({
  env: { DOPBASE_REAUTH_INTERVAL_MINUTES: "120" },
});

test(
  "CLI inspect reports the configured re-authentication interval",
  {
    tag: "@auth",
    annotation: about(
      "Starting the server with DOPBASE_REAUTH_INTERVAL_MINUTES=120 exposes 120 in POST /auth/cli/inspect.",
    ),
  },
  async () => {
    const cli = await ApiClient.create(app.url, "fresh", []);
    const device = await step(
      "POST /auth/cli/device starts a login",
      async () =>
        expectOk(
          await cli.post("/auth/cli/device", {
            hostname: "window-box",
            client: "dopbase e2e",
          }),
          201,
        ),
    );
    await step(
      "POST /auth/cli/inspect returns the configured 120-minute interval",
      async () => {
        const details = expectOk(
          await app.api.post("/auth/cli/inspect", {
            userCode: device.userCode,
          }),
        );
        expect(details.reauthIntervalMinutes).toBe(120);
      },
    );
    await cli.dispose();
  },
);
