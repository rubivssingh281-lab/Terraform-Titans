export interface VisionModuleBundle {
  vision: any;
  wasmPrefix: string;
}

export async function loadVisionModule(origin = window.location.origin): Promise<VisionModuleBundle> {
  const urls = [
    `${origin}/wasm/vision_bundle.mjs`,
    'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.8/vision_bundle.mjs',
    'https://unpkg.com/@mediapipe/tasks-vision@0.10.8/vision_bundle.mjs',
  ];

  for (const url of urls) {
    try {
      const mod = await import(/* @vite-ignore */ url);
      const wasmPrefix = url.startsWith(origin)
        ? `${origin}/wasm`
        : `${url.substring(0, url.lastIndexOf('/'))}/wasm`;
      return { vision: mod, wasmPrefix };
    } catch {
      console.warn(`Failed to import ESM vision from ${url}, trying fallback...`);
    }
  }

  throw new Error('All vision bundle ESM URLs failed to load. Check your internet connection.');
}
