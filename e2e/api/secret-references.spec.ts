import { about, expect, step, test, useServer } from "../harness/index.ts";
import { auditEvents, expectError, expectOk, runnerToken } from "./support.ts";

// References are off unless the server turns them on.
const app = useServer({ env: { DOPBASE_SECRET_REFERENCES: "true" } });

type Entry = { key: string; value: string };

function byKey(entries: Entry[]): Record<string, string> {
  return Object.fromEntries(entries.map((entry) => [entry.key, entry.value]));
}

test(
  "a runner token gets references filled in by the strict rules",
  {
    tag: "@secrets",
    annotation: about(
      "With DOPBASE_SECRET_REFERENCES=true, GET /runtime/secrets fills in ${KEY} from the same environment: chains resolve, a fallback covers a missing or empty key, a name that matches nothing stays as text, only exact typing counts, file secrets are invisible, a loop stays as written, and there is no escape.",
    ),
  },
  async () => {
    const env = await app.make.environment();
    const user = await app.make.secret(env, "DB_USER");
    const pass = await app.make.secret(env, "DB_PASS");
    const written: Record<string, string> = {
      DB_URL: "pgsql://${DB_USER}:${DB_PASS}@db:5432/app",
      HOST: "db.internal",
      BASE: "https://${HOST}",
      API_URL: "${BASE}/v1",
      PORT: "${MISSING_PORT:-5432}",
      EMPTY: "",
      EMPTY_OR_DEFAULT: "${EMPTY:-default}",
      BACKUP_CMD: "tar -czf ${HOME}/backup.tgz /data",
      WRONG_CASE: "${db_user}",
      SPACED: "${ DB_USER }",
      SHELL_STYLE: "$DB_USER",
      OTHER_ENV: "${shared.DB_USER}",
      NO_ESCAPE: "$${DB_USER}",
      LOOP_A: "a-${LOOP_B}",
      LOOP_B: "b-${LOOP_A}",
      INTO_LOOP: "c-${LOOP_A}",
      SELF: "x${SELF}",
      CERT_OR_NONE: "${TLS_CERT:-none}",
      CERT: "${TLS_CERT}",
    };
    await step("PUT each secret, stored as written", async () => {
      for (const [key, value] of Object.entries(written)) {
        expectOk(
          await app.api.put(`/environments/${env.id}/secrets/${key}`, {
            value,
          }),
        );
      }
      expectOk(
        await app.api.put(`/environments/${env.id}/secrets/TLS_CERT`, {
          value: "cert for ${DB_USER}",
          file: { name: "server.pem", encoding: "text" },
        }),
      );
    });
    const runner = await runnerToken(app, env);
    const api = await app.apiWithToken(runner.token);
    const values = await step(
      "GET /runtime/secrets with the runner token",
      async () =>
        byKey(expectOk(await api.get("/runtime/secrets")).entries as Entry[]),
    );
    await step(
      "Names that exist are filled in, chains to the end",
      async () => {
        expect(values.DB_URL).toBe(`pgsql://${user}:${pass}@db:5432/app`);
        expect(values.API_URL).toBe("https://db.internal/v1");
      },
    );
    await step("A fallback covers a missing or an empty key", async () => {
      expect(values.PORT).toBe("5432");
      expect(values.EMPTY_OR_DEFAULT).toBe("default");
    });
    await step("A name that matches no secret stays as text", async () => {
      expect(values.BACKUP_CMD).toBe("tar -czf ${HOME}/backup.tgz /data");
    });
    await step("Only an exactly typed ${KEY} counts", async () => {
      expect(values.WRONG_CASE).toBe("${db_user}");
      expect(values.SPACED).toBe("${ DB_USER }");
      expect(values.SHELL_STYLE).toBe("$DB_USER");
      expect(values.OTHER_ENV).toBe("${shared.DB_USER}");
      // There is no escape: `$$` is a `$` and then a reference.
      expect(values.NO_ESCAPE).toBe(`$${user}`);
    });
    await step("A loop and a reference into it stay as written", async () => {
      expect(values.LOOP_A).toBe("a-${LOOP_B}");
      expect(values.LOOP_B).toBe("b-${LOOP_A}");
      expect(values.INTO_LOOP).toBe("c-${LOOP_A}");
      expect(values.SELF).toBe("x${SELF}");
    });
    await step("File secrets are invisible and never changed", async () => {
      expect(values.CERT).toBe("${TLS_CERT}");
      expect(values.CERT_OR_NONE).toBe("none");
      expect(values.TLS_CERT).toBe("cert for ${DB_USER}");
    });
    const rotated = await app.make.secret(env, "DB_PASS");
    await step("A new DB_PASS reaches DB_URL with no edit to it", async () => {
      const after = byKey(
        expectOk(await api.get("/runtime/secrets")).entries as Entry[],
      );
      expect(after.DB_URL).toBe(`pgsql://${user}:${rotated}@db:5432/app`);
    });
    await step(
      "A name added later starts resolving on the next fetch",
      async () => {
        expectOk(
          await app.api.put(`/environments/${env.id}/secrets/HOME`, {
            value: "/srv",
          }),
        );
        const after = byKey(
          expectOk(await api.get("/runtime/secrets")).entries as Entry[],
        );
        expect(after.BACKUP_CMD).toBe("tar -czf /srv/backup.tgz /data");
      },
    );
    await api.dispose();
  },
);

test(
  "reveal and export give the stored text unless asked to resolve",
  {
    tag: "@secrets",
    annotation: about(
      "Reveal and a plain export return the value as stored, which is what the .env editor saves back. With ?references=resolve, export and reveal return what apps get, and the reveal is logged as such; any other value for references is refused.",
    ),
  },
  async () => {
    const env = await app.make.environment();
    const user = await app.make.secret(env, "DB_USER");
    expectOk(
      await app.api.put(`/environments/${env.id}/secrets/DB_URL`, {
        value: "pgsql://${DB_USER}@db",
      }),
    );
    const runner = await runnerToken(app, env);
    const api = await app.apiWithToken(runner.token);
    await step("POST /secrets/export keeps ${DB_USER}", async () => {
      const data = expectOk(
        await api.post(`/environments/${env.id}/secrets/export`),
      );
      expect(byKey(data.entries).DB_URL).toBe("pgsql://${DB_USER}@db");
    });
    await step(
      "?files=exclude, the editor's export, keeps it too",
      async () => {
        const data = expectOk(
          await api.post(
            `/environments/${env.id}/secrets/export?files=exclude`,
          ),
        );
        expect(byKey(data.entries).DB_URL).toBe("pgsql://${DB_USER}@db");
      },
    );
    await step("?references=resolve fills it in", async () => {
      const data = expectOk(
        await api.post(
          `/environments/${env.id}/secrets/export?references=resolve`,
        ),
      );
      expect(byKey(data.entries).DB_URL).toBe(`pgsql://${user}@db`);
    });
    await step("?references=yes is refused", async () => {
      const result = await api.post(
        `/environments/${env.id}/secrets/export?references=yes`,
      );
      expect(result.status).toBe(400);
    });
    await step("Reveal shows the value as stored", async () => {
      const data = expectOk(
        await app.api.post(`/environments/${env.id}/secrets/DB_URL/reveal`),
      );
      expect(data.value).toBe("pgsql://${DB_USER}@db");
    });
    await step("Reveal ?references=resolve fills it in", async () => {
      const data = expectOk(
        await app.api.post(
          `/environments/${env.id}/secrets/DB_URL/reveal?references=resolve`,
        ),
      );
      expect(data.value).toBe(`pgsql://${user}@db`);
    });
    await step("The audit log says the reveal was filled in", async () => {
      const [event] = await auditEvents(app, {
        action: "secret.revealed",
        environmentId: env.id,
      });
      expect(event?.metadata).toEqual({ key: "DB_URL", references: "resolve" });
    });
    await step("Reveal ?references=yes is refused", async () => {
      const result = await app.api.post(
        `/environments/${env.id}/secrets/DB_URL/reveal?references=yes`,
      );
      expect(result.status).toBe(400);
    });
    await step("The runner still can't reveal (403)", async () => {
      expectError(
        await api.post(`/environments/${env.id}/secrets/DB_URL/reveal`),
        403,
      );
    });
    await api.dispose();
  },
);

test(
  "the session says secret references are on",
  {
    tag: "@secrets",
    annotation: about(
      "GET /auth/session lists secret_references, which the Admin UI reads to show its reference helpers.",
    ),
  },
  async () => {
    await step("GET /auth/session lists secret_references", async () => {
      expect(expectOk(await app.api.get("/auth/session")).features).toContain(
        "secret_references",
      );
    });
  },
);
