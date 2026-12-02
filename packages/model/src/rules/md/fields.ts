import type { DataKey } from "../../keys";
import { type CompanyModel, elementsOfKind } from "../../model";
import type { DataField } from "../../types/data";

/**
 * The fields of every object that has fields (spec 1.1), by the object's key (`parent`), each
 * list sorted by key. Shared by the MD rules about fields (C4V-MD-008, C4V-MD-009, C4V-MD-010).
 */
export function fieldsByObject(model: CompanyModel): ReadonlyMap<DataKey, readonly DataField[]> {
  const fields = new Map<DataKey, DataField[]>();
  for (const field of elementsOfKind(model, "field")) {
    const siblings = fields.get(field.parent);
    if (siblings === undefined) fields.set(field.parent, [field]);
    else siblings.push(field);
  }
  return fields;
}
