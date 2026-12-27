// We ship npm dependencies on disk. Returning null selects the upstream
// createRequire fallback instead of Kimi's single-executable asset cache.
export function loadNativePackage<T>(_name: string): T | null {
  return null;
}
