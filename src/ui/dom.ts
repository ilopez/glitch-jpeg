type Child = Node | string;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...children);
  return e;
}

/** Object URL for JPEG bytes. Callers own it and revoke it when it is replaced. */
export function jpegUrl(bytes: Uint8Array): string {
  return URL.createObjectURL(new Blob([bytes as BlobPart], { type: "image/jpeg" }));
}

const usable = (i: HTMLImageElement) => i.complete && i.naturalWidth > 0;

/** Mean absolute RGB difference (0–255) between two loaded images, at 256 px. */
export function meanDiff(a: HTMLImageElement, b: HTMLImageElement): number | null {
  if (!usable(a) || !usable(b)) return null;
  const S = 256;
  const px = (img: HTMLImageElement) => {
    const c = document.createElement("canvas"); c.width = c.height = S;
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(img, 0, 0, S, S);
    return g.getImageData(0, 0, S, S).data;
  };
  const A = px(a), B = px(b);
  let sum = 0;
  for (let i = 0; i < A.length; i += 4) sum += Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]);
  return sum / ((A.length / 4) * 3);
}
