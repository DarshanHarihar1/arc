import { describe, it, expect, vi, afterEach } from "vitest";
import { compressImage } from "./photo";

class FailingImage {
  onload: (() => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  set src(_value: string) {
    queueMicrotask(() => this.onerror?.(new Event("error")));
  }
}

describe("compressImage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("revokes the object URL when the image fails to load", async () => {
    vi.stubGlobal("Image", FailingImage);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-url");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const file = new File(["not an image"], "bad.jpg", { type: "image/jpeg" });
    await expect(compressImage(file)).rejects.toBeInstanceOf(Event);

    expect(revoke).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledWith("blob:mock-url");
  });
});
