/** Deterministic, DOM-free exports of already-derived and laid-out views. */

export { textWidth } from "../layout/sizes";
export {
  colouredProperty,
  isPropertyPaletteColour,
  PROPERTY_PALETTE,
  type PropertyLegendRow,
  type PropertyPaletteColour,
  type PropertyValueColours,
  propertyLegendRows,
  STANDARD_DEPARTMENT_COLOURS,
  STANDARD_PROPERTY_COLOURS,
  STANDARD_SYSTEM_KIND_COLOURS,
  type SystemKinds,
  standardColours,
  withStandardColours,
} from "./property-colours";
export {
  type ExportMetadata,
  renderTableSvg,
  renderViewSvg,
  type SvgExport,
  type TableSvgOptions,
  type ViewSvgOptions,
} from "./svg";
export {
  EXPORT_THEMES,
  type ExportAccent,
  type ExportPalette,
  type ExportTheme,
  exportPalette,
} from "./themes";
