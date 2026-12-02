import { describe, expect, test } from "vitest";
import { ast } from "../src/index.js";
import { parse, parseOne, refs, statement } from "./helpers.js";

describe("interface (spec §9)", () => {
  test("directed interface with all statements", () => {
    const iface = parseOne(
      `interface erp_mes_fa erp.pps -> mes "Fertigungsaufträge" {
        description "Freigegebene Aufträge"
        protocol rest
        format json
        trigger schedule "alle 15 Minuten"
        middleware integration
        carries fertigungsauftrag, material, stueckliste.fertigung
        owner it
      }`,
      ast.isInterface,
    );
    expect([iface.name, iface.source.$refText, iface.target.$refText, iface.displayName]).toEqual([
      "erp_mes_fa",
      "erp.pps",
      "mes",
      "Fertigungsaufträge",
    ]);
    expect(iface.bidirectional).toBe(false);
    expect(statement(iface, ast.isProtocolStatement).value).toBe("rest");
    expect(statement(iface, ast.isFormatStatement).value).toBe("json");
    const trigger = statement(iface, ast.isTriggerStatement);
    expect([trigger.value, trigger.schedule]).toEqual(["schedule", "alle 15 Minuten"]);
    expect(statement(iface, ast.isMiddlewareStatement).target.$refText).toBe("integration");
    expect(refs(statement(iface, ast.isCarriesStatement).targets)).toEqual([
      "fertigungsauftrag",
      "material",
      "stueckliste.fertigung",
    ]);
    expect(statement(iface, ast.isOwnerStatement).target.$refText).toBe("it");
  });

  test("bidirectional interface", () => {
    const iface = parseOne(
      `interface cad_plm cad <-> plm "CAD-Integration" { trigger ondemand }`,
      ast.isInterface,
    );
    expect(iface.bidirectional).toBe(true);
    const trigger = statement(iface, ast.isTriggerStatement);
    expect([trigger.value, trigger.schedule]).toEqual(["ondemand", undefined]);
  });

  test("protocol, format and trigger are open value sets, not keywords", () => {
    const iface = parseOne(
      `interface x a -> b "X" { protocol manual  format edifact  trigger manual }`,
      ast.isInterface,
    );
    expect(statement(iface, ast.isProtocolStatement).value).toBe("manual");
    expect(statement(iface, ast.isFormatStatement).value).toBe("edifact");
    expect(statement(iface, ast.isTriggerStatement).value).toBe("manual");
  });

  test("manual is a step keyword, but a soft keyword after protocol, format and trigger", () => {
    const iface = parseOne(
      `interface erp_webshop_preise erp -> webshop "Preise" {
        protocol manual
        format manual
        trigger manual
      }`,
      ast.isInterface,
    );
    expect(statement(iface, ast.isProtocolStatement).value).toBe("manual");
    expect(statement(iface, ast.isFormatStatement).value).toBe("manual");
    expect(statement(iface, ast.isTriggerStatement).value).toBe("manual");
    expect(parse(`interface manual a -> b "X"`).diagnostics).not.toEqual([]);
  });

  test("interface without a block", () => {
    const iface = parseOne(`interface x a -> b "X"`, ast.isInterface);
    expect(iface.statements).toEqual([]);
  });

  test("the header needs source, arrow, target and display name", () => {
    expect(parse(`interface x a b "X"`).diagnostics).not.toEqual([]);
    expect(parse(`interface x a -> b`).diagnostics).not.toEqual([]);
    expect(parse(`interface x -> b "X"`).diagnostics).not.toEqual([]);
  });
});
