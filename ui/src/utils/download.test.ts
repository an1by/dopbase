import { afterEach, describe, expect, it, vi } from "vitest";
import { saveBlob } from "./download";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("saveBlob", () => {
  it("downloads the blob under the file name and frees the URL", () => {
    const blob = new Blob(["x"]);
    const createUrl = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:fake");
    const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockReturnValue();
    const clicked: { href: string; download: string; attached: boolean }[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push({
        href: this.href,
        download: this.download,
        attached: document.body.contains(this),
      });
    });

    saveBlob(blob, "master.key");

    expect(createUrl).toHaveBeenCalledWith(blob);
    expect(clicked).toEqual([
      { href: "blob:fake", download: "master.key", attached: true },
    ]);
    expect(revokeUrl).toHaveBeenCalledWith("blob:fake");
    expect(document.querySelector("a[download]")).toBeNull();
  });
});
