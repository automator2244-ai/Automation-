// Loads the Heebo fonts (brand font, Hebrew + Latin) used to write the
// certificate and captions into the signed PDF. They are served as static
// Pages assets (public/fonts) and cached in the isolate after the first load.
import type { Env } from "./util";

export interface PdfFonts {
  regular: Uint8Array;
  bold: Uint8Array;
}

let cache: PdfFonts | null = null;

export async function loadFonts(env: Env, request: Request): Promise<PdfFonts> {
  if (cache) return cache;
  const origin = new URL(request.url).origin;
  const fetchFont = async (path: string) => {
    const res = await env.ASSETS.fetch(new Request(origin + path));
    if (!res.ok) throw new Error(`font load failed: ${path} (${res.status})`);
    return new Uint8Array(await res.arrayBuffer());
  };
  const [regular, bold] = await Promise.all([
    fetchFont("/fonts/heebo-regular.ttf"),
    fetchFont("/fonts/heebo-bold.ttf"),
  ]);
  cache = { regular, bold };
  return cache;
}
