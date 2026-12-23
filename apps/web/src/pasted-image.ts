import { imagesPath, maxImageBytes } from "@urakle/protocol";

const maxSidePixels = 2000;
const jpegQuality = 0.85;
const acceptedTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

type PastedData = { files: ArrayLike<File>; getData(format: string): string };

export function pastedImages(data: PastedData): File[] {
  const images = Array.from(data.files).filter(({ type }) => type.startsWith("image/"));
  const fileNames = new Set(images.map(({ name }) => name));
  const hasOwnText = data.getData("text/plain").split(/[\r\n]+/).some((line) => line !== "" && !fileNames.has(line));
  return hasOwnText ? [] : images;
}

export async function uploadImage(image: Blob): Promise<string> {
  const body = await fittedImage(image);
  const response = await fetch(imagesPath, { method: "POST", body }).catch(() => {
    throw new Error("The image was not added: the server cannot be reached.");
  });
  const { name, error } = (await response.json()) as { name?: string; error?: string };
  if (name === undefined) throw new Error(error ?? "The image was not added.");
  return name;
}

async function fittedImage(image: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(image).catch(() => {
    throw new Error("The image was not added: it could not be read.");
  });
  try {
    const scale = Math.min(1, maxSidePixels / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && image.size <= maxImageBytes && acceptedTypes.has(image.type)) return image;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    context?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const png = image.type === "image/jpeg" ? null : await encoded(canvas, "image/png");
    if (png && png.size <= maxImageBytes) return png;
    if (context) {
      context.globalCompositeOperation = "destination-over";
      context.fillStyle = "white";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    const jpeg = await encoded(canvas, "image/jpeg");
    if (jpeg && jpeg.size <= maxImageBytes) return jpeg;
    throw new Error("The image was not added: it is too large, even after shrinking it.");
  } finally {
    bitmap.close();
  }
}

function encoded(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, jpegQuality));
}
