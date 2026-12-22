/** The WebGPU adapter, or null when there is none worth using: a software one is slower than the CPU engine. */
export async function findGpu(): Promise<GPUAdapter | null> {
  // Missing on older browsers and outside secure contexts, whatever the type says.
  const gpu = navigator.gpu as GPU | undefined;
  const adapter = await gpu?.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
  // `info` is missing on some browsers that already have WebGPU.
  return adapter && !(adapter.info as GPUAdapterInfo | undefined)?.isFallbackAdapter ? adapter : null;
}
