// The two typefaces the app ships with (SIL Open Font License, see fonts/OFL-*.txt). They are served
// by the app itself so no page ever loads anything from another site.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('./fonts/', import.meta.url));

export const FONT_FILES = ['archivo.woff2', 'jetbrains-mono.woff2'] as const;
export type FontFile = (typeof FONT_FILES)[number];

const cache = new Map<string, Uint8Array>();

/** The font file's bytes, or null for any name that isn't one of ours. */
export function fontBytes(name: string): Uint8Array | null {
  if (!(FONT_FILES as readonly string[]).includes(name)) return null;
  let bytes = cache.get(name);
  if (!bytes) {
    bytes = new Uint8Array(readFileSync(DIR + name));
    cache.set(name, bytes);
  }
  return bytes;
}

/** @font-face rules for the stylesheet. Both files are variable fonts covering every weight used. */
export const FONT_FACES = `
@font-face { font-family: "Archivo"; font-style: normal; font-weight: 100 900; font-display: swap;
  src: url(/fonts/archivo.woff2) format("woff2"); }
@font-face { font-family: "JetBrains Mono"; font-style: normal; font-weight: 100 800; font-display: swap;
  src: url(/fonts/jetbrains-mono.woff2) format("woff2"); }
`;
