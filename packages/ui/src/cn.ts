import { type ClassNameValue, twMerge } from 'tailwind-merge';

/** Joins class names; later Tailwind classes win over earlier conflicting ones. */
export function cn(...classes: ClassNameValue[]): string {
  return twMerge(classes);
}
