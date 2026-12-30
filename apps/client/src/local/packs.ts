import type { Deal } from "./engine";
// Match Go's filename order and draw from one pool so each pair has equal odds.
function collect(files: __MetroModuleApi.RequireContext) {
  const result: Record<string, Deal["words"][]> = {};
  for (const file of files.keys().sort()) {
    result[file.slice(2, -5)] = files<Deal["words"][]>(file);
  }
  return result;
}
export const packs = {
  en: collect(
    require.context(
      "../../../../services/api/internal/catalog/en",
      false,
      /\.json$/,
    ),
  ),
  id: collect(
    require.context(
      "../../../../services/api/internal/catalog/id",
      false,
      /\.json$/,
    ),
  ),
};
