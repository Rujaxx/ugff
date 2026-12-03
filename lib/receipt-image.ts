import { toJpeg } from "html-to-image";
import { brand } from "@/lib/brand";

/** The file a receipt is saved as: the receipt number plus .jpg. */
export function receiptFileName(receiptNo: string): string {
  return `${receiptNo}.jpg`;
}

/** Make sure both the Latin and Devanagari faces are ready before the slip is drawn. */
async function fontsReady(): Promise<void> {
  if (!("fonts" in document)) return;
  try {
    await Promise.all([
      document.fonts.load('16px "Noto Serif"'),
      document.fonts.load('600 16px "Noto Serif"'),
      document.fonts.load('16px "Noto Sans"'),
      document.fonts.load("16px sans-serif", "रसीद राशि"),
    ]);
    await document.fonts.ready;
  } catch {
    // A font that fails to load falls back to the system one; the image is still readable.
  }
}

/** Draw the slip as a JPEG: 2x pixel ratio, white page, quality 0.92. */
export async function slipToJpeg(node: HTMLElement): Promise<Blob> {
  await fontsReady();
  // The first pass lets the browser fetch fonts and the logo into the clone; the second is kept.
  await toJpeg(node, { quality: 0.5, pixelRatio: 1, backgroundColor: brand.colors.bg });
  const dataUrl = await toJpeg(node, {
    quality: 0.92,
    pixelRatio: 2,
    backgroundColor: brand.colors.bg,
  });
  return (await fetch(dataUrl)).blob();
}

export type SaveResult = "shared" | "downloaded" | "cancelled";

/**
 * Hand the image to the person: the share sheet on a phone that can share files, otherwise a
 * normal download. Closing the share sheet is not an error.
 */
export async function saveReceipt(blob: Blob, fileName: string): Promise<SaveResult> {
  const file = new File([blob], fileName, { type: "image/jpeg" });
  const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  if (coarse && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: fileName });
      return "shared";
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
      // Any other failure: fall through to a plain download.
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return "downloaded";
}
