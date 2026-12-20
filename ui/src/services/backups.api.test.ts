// @vitest-environment node
// happy-dom's FormData drops the file name given to append() for a Blob and
// names it "blob", so the master.key name can only be checked under Node.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "./http.client";
import * as backups from "./backups.api";

vi.mock("./http.client", () => ({ apiRequest: vi.fn() }));

const request = vi.mocked(apiRequest);

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue({ message: "OK", data: {} });
});

function sent(): { path: string; method: string; body: unknown } {
  const [path, options] = request.mock.calls[0] ?? [];
  return {
    path: String(path),
    method: options?.method ?? "GET",
    body: options?.body,
  };
}

const raw = { key: "b.db", size: 3, created_at: "2026-01-01" };

describe("backups api", () => {
  const report = (rows: number, archivedAuditRecords: number) => ({
    upgradedFrom: "0.1.0",
    tables: {},
    dropped: [{ table: "a", rows, reason: "x" }],
    changed: [{ table: "b", rows, reason: "y" }],
    archivedAuditRecords,
  });

  it("summarizes an upgrade in the singular for one of each", () => {
    expect(backups.upgradeSummary(report(1, 1))).toBe(
      "It was made by Dopbase 0.1.x and upgraded: 1 row left out, 1 value changed, 1 audit record from before the hash chain archived. Restoring it signs everyone out.",
    );
  });

  it("summarizes an upgrade in the plural for several of each", () => {
    expect(backups.upgradeSummary(report(2, 4))).toBe(
      "It was made by Dopbase 0.1.x and upgraded: 2 rows left out, 2 values changed, 4 audit records from before the hash chain archived. Restoring it signs everyone out.",
    );
  });

  it("leaves archived audit records out of the summary when there are none", () => {
    expect(backups.upgradeSummary(report(0, 0))).toBe(
      "It was made by Dopbase 0.1.x and upgraded: 0 rows left out, 0 values changed. Restoring it signs everyone out.",
    );
  });

  it("maps listed backups to the app's field names", async () => {
    request.mockResolvedValueOnce({ message: "OK", data: [raw] });
    await expect(backups.fetchBackups()).resolves.toEqual([
      { key: "b.db", size: 3, createdAt: "2026-01-01" },
    ]);
  });

  it("lists no backups when the server sends no data", async () => {
    request.mockResolvedValueOnce({ message: "OK", data: null });
    await expect(backups.fetchBackups()).resolves.toEqual([]);
  });

  it("creates a backup with a trimmed name or none", async () => {
    request.mockResolvedValue({ message: "OK", data: raw });
    await expect(backups.createBackup("  nightly ")).resolves.toMatchObject({
      key: "b.db",
    });
    expect(sent().body).toEqual({ name: "nightly" });
    request.mockClear();
    await backups.createBackup("   ");
    expect(sent().body).toEqual({ name: undefined });
  });

  describe("uploadBackup", () => {
    const backup = new File(["db"], "b.db");

    async function upload(masterKey?: File | string): Promise<FormData> {
      request.mockResolvedValue({ message: "OK", data: raw });
      await backups.uploadBackup(backup, masterKey);
      expect(sent()).toMatchObject({
        path: "/api/v1/backups/upload",
        method: "POST",
      });
      return sent().body as FormData;
    }

    it("sends only the backup file when there is no key", async () => {
      const body = await upload();
      expect([...body.keys()]).toEqual(["file"]);
      expect(body.get("file")).toBe(backup);
    });

    it("sends a pasted key trimmed, as a master.key file", async () => {
      const body = await upload(" abc ");
      expect(body.get("file")).toBe(backup);
      const key = body.get("master_key") as File;
      expect(key).toBeInstanceOf(File);
      expect(key.name).toBe("master.key");
      await expect(key.text()).resolves.toBe("abc");
    });

    it("sends a picked key file as it is", async () => {
      const keyFile = new File(["k"], "prod.key");
      const body = await upload(keyFile);
      expect(body.get("file")).toBe(backup);
      const key = body.get("master_key") as File;
      expect(key.name).toBe("prod.key");
      await expect(key.text()).resolves.toBe("k");
    });
  });

  it("restores with or without a master key", async () => {
    await backups.restoreBackup("b 1", " key ");
    expect(sent()).toMatchObject({
      path: "/api/v1/backups/b%201/restore",
      method: "POST",
      body: { master_key: "key" },
    });
    request.mockClear();
    await backups.restoreBackup("b1");
    expect(sent().body).toBeUndefined();
  });

  it("deletes a backup by its encoded key", async () => {
    await backups.deleteBackup("b 1");
    expect(sent()).toMatchObject({
      path: "/api/v1/backups/b%201",
      method: "DELETE",
    });
  });

  it("builds a download URL with the key encoded", () => {
    expect(backups.downloadBackupUrl("a/b")).toBe("/api/v1/backups/a%2Fb");
  });

  it("asks for the master key as a blob", async () => {
    await backups.downloadMasterKeyBlob();
    expect(request).toHaveBeenCalledWith("/api/v1/backups/master-key", {
      method: "GET",
      responseType: "blob",
    });
  });
});
