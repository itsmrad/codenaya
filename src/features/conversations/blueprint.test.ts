import { describe, expect, test } from "vitest";

import { detectCredential } from "@/features/integrations/credential-guard";

import { MAX_DRAFT_ROWS, MAX_ROW_ABOUT_LENGTH, MAX_ROW_NAME_LENGTH, blueprintMessage, cleanBlueprint } from "./blueprint";

const row = (name: string, about = "") => ({ name, about });

describe("cleanBlueprint", () => {
  test("cuts to the limits, puts each row on one line and drops empty and double rows", () => {
    const clean = cleanBlueprint({
      pages: [row("  Orders\n", "See\n\n new orders"), row("orders", "again"), row(" "), row("x".repeat(500), "y".repeat(500)), ...Array.from({ length: 30 }, (_, i) => row(`Page ${i}`))],
      data: Array.from({ length: 30 }, (_, i) => row(`Data ${i}`)),
    })!;
    expect(clean.pages[0]).toEqual({ name: "Orders", about: "See new orders" });
    expect(clean.pages[1]).toEqual({ name: "x".repeat(MAX_ROW_NAME_LENGTH), about: "y".repeat(MAX_ROW_ABOUT_LENGTH) });
    expect(clean.pages).toHaveLength(MAX_DRAFT_ROWS.pages);
    expect(clean.data).toHaveLength(MAX_DRAFT_ROWS.data);
  });

  test("is null when no page is left", () => {
    expect(cleanBlueprint({ pages: [row("  ", "text")], data: [row("Orders")] })).toBeNull();
  });
});

describe("blueprintMessage", () => {
  test("holds every row as it stands, in order", () => {
    expect(blueprintMessage({
      pages: [row("Orders", "See new\norders"), row("Delivery schedule"), row("", "Something with a map"), row("", " ")],
      data: [row("Customer", "name, phone")],
    })).toBe(
      "Build this plan:\n\nI checked this plan myself. Where it differs from the text above, follow the plan. Build all of its pages and no others.\n\n" +
      "### Pages\n- [ ] Orders: See new orders\n- [ ] Delivery schedule\n- [ ] Something with a map\n\n### Data\n- [ ] Customer: name, phone",
    );
  });

  test("leaves out an empty data section, and is null without a page", () => {
    expect(blueprintMessage({ pages: [row("Home")], data: [row("")] })).not.toContain("### Data");
    expect(blueprintMessage({ pages: [row(" ")], data: [row("Customer")] })).toBeNull();
  });

  test("a page about keys isn't taken for a key, a key in a row is", () => {
    const text = (about: string) => blueprintMessage({ pages: [row("API key", about)], data: [] })!;
    expect(detectCredential(text("shows the team's keys and who made them")).detected).toBe(false);
    expect(detectCredential(text("ghp_abcdefghijklmnopqrstuvwxyz123456")).detected).toBe(true);
  });
});
