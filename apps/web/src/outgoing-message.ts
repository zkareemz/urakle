export type OutgoingMessage = { prompt: string; images?: string[] };

export type AttachedImage = { key: string; name?: string };

export function attachedImages(names: readonly string[] = []): AttachedImage[] {
  return names.map((name) => ({ key: name, name }));
}

export function outgoingMessage(prompt: string, attached: readonly AttachedImage[]): OutgoingMessage {
  const images = attached.flatMap(({ name }) => name ?? []);
  return images.length > 0 ? { prompt, images } : { prompt };
}
