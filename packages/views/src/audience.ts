import type { Audience, SystemParts } from "./types";

/**
 * What an audience mode shows (docs/product/views.md, "Audience modes"). Presentation only: every
 * user may switch modes, and nothing here is a permission (ADR-0008).
 */
export interface AudiencePreset {
  /** Interfaces between the same two nodes are drawn as one edge (with a count). */
  readonly aggregateInterfaces: boolean;
  /** Roles are drawn; otherwise their usage is drawn from their department. */
  readonly showRoles: boolean;
  /** Attribute groups are folded into their master-data object. */
  readonly foldAttributeGroups: boolean;
  /** Zones are drawn without their assets (with a count badge) where all assets would show. */
  readonly collapseZones: boolean;
  /** Transaction data created in the focus system is drawn at L2. */
  readonly showTransactionData: boolean;
  /** L3 parts when the request does not say. */
  readonly defaultParts: SystemParts;
  /** One summary badge per item instead of one badge per diagnostic code. */
  readonly summarizeFindings: boolean;
  /** Ids, ISA-95 levels, technologies, protocols, formats, triggers and middleware. */
  readonly technicalDetails: boolean;
  /** Data carried by interfaces and the purposes of `uses` statements. */
  readonly businessDetails: boolean;
  /**
   * Edge labels that hold text only are drawn beside their route. Otherwise such a label gets no
   * room in the layout and the canvas shows it on hover or selection (`ViewEdge.labelOnDemand`);
   * labels with journey step chips or finding badges stay.
   */
  readonly edgeTextLabels: boolean;
  /**
   * With `LandscapeRequest.collapsed: "auto"`, the company landscape (L0) starts as the overview:
   * every group collapsed, unless a filter is set. Otherwise it does so only
   * beyond `COLLAPSE_AUTO_MAX_CARDS`.
   */
  readonly collapsedOverview: boolean;
}

export const AUDIENCE_PRESETS: Readonly<Record<Audience, AudiencePreset>> = {
  /** Überblick: company-wide picture, risks and gaps; calm, aggregated. */
  management: {
    aggregateInterfaces: true,
    showRoles: false,
    foldAttributeGroups: true,
    collapseZones: true,
    showTransactionData: false,
    defaultParts: "functional",
    summarizeFindings: true,
    technicalDetails: false,
    businessDetails: false,
    edgeTextLabels: false,
    collapsedOverview: true,
  },
  /** Fachbereich: "my department", without technical interface details. */
  keyUser: {
    aggregateInterfaces: false,
    showRoles: true,
    foldAttributeGroups: false,
    collapseZones: false,
    showTransactionData: false,
    defaultParts: "functional",
    summarizeFindings: false,
    technicalDetails: false,
    businessDetails: true,
    edgeTextLabels: true,
    collapsedOverview: false,
  },
  /** Architektur: everything, technically precise. */
  expert: {
    aggregateInterfaces: false,
    showRoles: true,
    foldAttributeGroups: false,
    collapseZones: false,
    showTransactionData: true,
    defaultParts: "technical",
    summarizeFindings: false,
    technicalDetails: true,
    businessDetails: true,
    edgeTextLabels: true,
    collapsedOverview: false,
  },
};
