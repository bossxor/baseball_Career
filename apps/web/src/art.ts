/** Decorative public artwork follows Vite's deployment base (also works in SSR tests). */
export const artUrl = (filename: string): string => `${import.meta.env?.BASE_URL ?? './'}art/${filename}`;
