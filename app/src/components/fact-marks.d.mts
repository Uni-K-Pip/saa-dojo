import type { Root } from 'mdast';
import type { FactMark } from '../content/types';

export function sentenceMarkNames(sentences: readonly string[]): string[];
export function placeFactMarks(tree: Root, source: string, marks: readonly FactMark[]): string[];
export function remarkFactMarks(marks?: readonly FactMark[]): (tree: Root, file: { toString(): string }) => void;
