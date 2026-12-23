import { chipMark, withoutChipMarks, type Chip, type Draft } from "./message-draft.ts";

export type TextRange = { start: number; end: number };

export type ChipIcons = Record<Chip["kind"], Node | null>;

const chipClass =
  "mx-px mt-0.5 inline-flex max-w-full items-center gap-1 rounded-md bg-lift px-1.5 align-top text-[0.92em] leading-5 font-medium select-none";

export function readDraft(root: HTMLElement): Draft {
  const draft: Draft = { text: "", chips: [] };
  const visit = (node: Node) => {
    const chip = chipOf(node);
    if (chip !== undefined) {
      draft.text += chipMark;
      draft.chips.push(chip);
    } else if (node instanceof Text) draft.text += withoutChipMarks(node.data);
    else if (isLineBreak(node, root)) draft.text += "\n";
    else node.childNodes.forEach(visit);
  };
  root.childNodes.forEach(visit);
  return draft;
}

export function renderDraft(root: HTMLElement, draft: Draft, icons: ChipIcons) {
  const nodes: Node[] = [];
  draft.text.split(chipMark).forEach((text, index) => {
    const chip = draft.chips[index - 1];
    if (chip) nodes.push(chipElement(chip, icons[chip.kind]));
    if (text) nodes.push(document.createTextNode(text));
  });
  if (draft.text.endsWith("\n") || draft.text.endsWith(chipMark)) nodes.push(document.createElement("br"));
  root.replaceChildren(...nodes);
}

export function selectedRange(root: HTMLElement): TextRange | undefined {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0) return undefined;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return undefined;
  return {
    start: offsetOf(root, range.startContainer, range.startOffset),
    end: offsetOf(root, range.endContainer, range.endOffset),
  };
}

export function selectOffset(root: HTMLElement, offset: number) {
  const selection = document.getSelection();
  if (!selection) return;
  const [node, nodeOffset] = positionOf(root, offset);
  selection.collapse(node, nodeOffset);
}

function chipElement({ kind, value }: Chip, icon: Node | null): HTMLElement {
  const chip = document.createElement("span");
  chip.contentEditable = "false";
  chip.dataset.chip = value;
  chip.dataset.kind = kind;
  chip.title = value;
  chip.className = chipClass;
  if (icon) chip.append(icon.cloneNode(true));
  const name = document.createElement("span");
  name.className = "truncate";
  name.textContent = kind === "file" ? (value.split("/").filter(Boolean).at(-1) ?? value) : value;
  chip.append(name);
  return chip;
}

function chipOf(node: Node): Chip | undefined {
  if (!(node instanceof HTMLElement) || node.dataset.chip === undefined) return undefined;
  return { kind: node.dataset.kind === "agent" ? "agent" : "file", value: node.dataset.chip };
}

function isLineBreak(node: Node, root: HTMLElement): boolean {
  return node instanceof HTMLBRElement && node !== root.lastChild;
}

function lengthOf(node: Node, root: HTMLElement): number {
  if (chipOf(node) !== undefined) return 1;
  if (node instanceof Text) return withoutChipMarks(node.data).length;
  if (node instanceof HTMLBRElement) return isLineBreak(node, root) ? 1 : 0;
  let total = 0;
  node.childNodes.forEach((child) => (total += lengthOf(child, root)));
  return total;
}

function offsetOf(root: HTMLElement, target: Node, targetOffset: number): number {
  let total = 0;
  const visit = (node: Node): boolean => {
    if (node === target) {
      if (node instanceof Text) total += withoutChipMarks(node.data.slice(0, targetOffset)).length;
      else if (chipOf(node) !== undefined) total += targetOffset > 0 ? 1 : 0;
      else for (const child of Array.from(node.childNodes).slice(0, targetOffset)) total += lengthOf(child, root);
      return true;
    }
    if (chipOf(node) !== undefined && node.contains(target)) {
      total += 1;
      return true;
    }
    if (node instanceof Text || node instanceof HTMLBRElement || chipOf(node) !== undefined) {
      total += lengthOf(node, root);
      return false;
    }
    return Array.from(node.childNodes).some(visit);
  };
  visit(root);
  return total;
}

function positionOf(root: HTMLElement, offset: number): [Node, number] {
  let remaining = offset;
  const find = (parent: Node): [Node, number] | undefined => {
    const children = Array.from(parent.childNodes);
    for (const [index, child] of children.entries()) {
      if (child instanceof Text) {
        if (remaining <= child.data.length) return [child, remaining];
        remaining -= child.data.length;
        continue;
      }
      const length = lengthOf(child, root);
      if (remaining === 0 && (chipOf(child) !== undefined || child instanceof HTMLBRElement)) return [parent, index];
      if (chipOf(child) === undefined && !(child instanceof HTMLBRElement) && remaining <= length) {
        const inside = find(child);
        if (inside) return inside;
      }
      remaining -= length;
    }
    return undefined;
  };
  const found = find(root);
  if (found) return found;
  const last = root.lastChild;
  return [root, last instanceof HTMLBRElement ? root.childNodes.length - 1 : root.childNodes.length];
}
