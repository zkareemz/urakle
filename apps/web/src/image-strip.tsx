import { useState } from "react";
import { Image, ImageOff, LoaderCircle, X } from "lucide-react";
import { Button } from "react-aria-components";
import { imagesPath } from "@urakle/protocol";
import type { AttachedImage } from "./outgoing-message.ts";

type ImageStripProps = {
  images: readonly AttachedImage[];
  className?: string;
  onRemove?(key: string): void;
};

const tile = "grid size-16 place-items-center overflow-hidden rounded-xl bg-lift text-faint";

export function ImageStrip({ images, className = "", onRemove }: ImageStripProps) {
  if (images.length === 0) return null;
  return (
    <ul aria-label="Images" className={`flex flex-wrap gap-2 ${className}`}>
      {images.map(({ key, name }, index) => (
        <li key={key} className="relative">
          {name === undefined
            ? <span role="status" aria-label="Adding image" className={tile}><LoaderCircle size={18} className="motion-safe:animate-spin" /></span>
            : <Thumbnail name={name} label={`Image ${index + 1}`} />}
          {onRemove && (
            <Button
              aria-label={`Remove image ${index + 1}`}
              onPress={() => onRemove(key)}
              className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-ink text-surface"
            >
              <X size={12} strokeWidth={2.5} />
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

export function AgentImages({ names }: { names: readonly string[] }) {
  if (names.length === 0) return null;
  return (
    <ul aria-label="Images from the agent" className="flex flex-wrap items-start gap-2">
      {names.map((name, index) => (
        <li key={name} className="max-w-full"><AgentImage name={name} label={`Agent image ${index + 1}`} /></li>
      ))}
    </ul>
  );
}

function AgentImage({ name, label }: { name: string; label: string }) {
  const [isMissing, setIsMissing] = useState(false);
  const [hasOwnSize, setHasOwnSize] = useState(true);
  if (isMissing) return <MissingImage />;
  const address = `${imagesPath}/${name}`;
  return (
    <a href={address} target="_blank" rel="noreferrer" className="block w-fit max-w-full overflow-hidden rounded-xl border border-lift bg-white">
      <img
        src={address}
        alt={label}
        loading="lazy"
        onLoad={({ currentTarget }) => {
          if (currentTarget.clientWidth === 0) setHasOwnSize(false);
        }}
        onError={() => setIsMissing(true)}
        className={`max-h-80 max-w-full object-contain ${hasOwnSize ? "" : "w-80"}`}
      />
    </a>
  );
}

function MissingImage() {
  return <span role="img" aria-label="Image unavailable" title="Image unavailable" className={tile}><ImageOff size={18} /></span>;
}

export function ImageCount({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <span role="img" aria-label={count === 1 ? "1 image" : `${count} images`} className="flex shrink-0 items-center gap-1 text-[13px] text-faint">
      <Image size={14} />{count}
    </span>
  );
}

function Thumbnail({ name, label }: { name: string; label: string }) {
  const [isMissing, setIsMissing] = useState(false);
  if (isMissing) return <MissingImage />;
  const address = `${imagesPath}/${name}`;
  return (
    <a href={address} target="_blank" rel="noreferrer" className={tile}>
      <img src={address} alt={label} onError={() => setIsMissing(true)} className="size-full object-cover" />
    </a>
  );
}
