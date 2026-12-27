// The unmodified upstream theme fixtures create a temporary KIMI_CODE_HOME.
export function getDataDir() {
  if (!process.env.KIMI_CODE_HOME) throw Error("Missing test fixture");
  return process.env.KIMI_CODE_HOME;
}
