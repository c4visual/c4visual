import { PALETTE_CLASSES } from "@c4visual/diagram-ui";
import { cleanup, render, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { Avatar, avatarColour, initials } from "../src/components/ui/avatar";
import { PUBLIC_DEMO, renderApp, session, VISITOR_SESSION } from "./helpers";

describe("initials", () => {
  test.each([
    ["Dirk Mertens", "DM"],
    ["Mertens Dirk (IT)", "MD"],
    ["Dirk Mertens [extern]", "DM"],
    ["Dirk Mertens - IT", "DI"],
    ["admin", "AD"],
    ["Gast", "GA"],
    // Text in brackets is left out wherever it stands, also without a space or a closing bracket.
    ["(IT) Dirk Mertens", "DM"],
    ["Dirk Mertens(IT Werk 2)", "DM"],
    ["Dirk Mertens (IT", "DM"],
    ["Dirk Mertens (IT (extern))", "DM"],
    ["Dirk (IT)", "DI"],
    // Never punctuation, also inside a word.
    ["O'Neil", "ON"],
    ["d.mertens@example.com", "DM"],
    ["& Mertens", "ME"],
    ["Werk 2", "W2"],
    // Nothing left: the first letters or digits; none at all: nothing (the icon).
    ["(IT)", "IT"],
    ["[7]", "7"],
    ["(-)", ""],
    ["   ", ""],
    ["", ""],
    // Beyond ASCII, composed or not, and beyond the first Unicode plane.
    ["Özlem Ünal", "ÖÜ"],
    ["özlem ünal", "ÖÜ"],
    ["O\u0308zlem U\u0308nal", "ÖÜ"],
    ["Łukasz Żak", "ŁŻ"],
    ["Дмитрий Иванов", "ДИ"],
    ["𠮷田 太郎", "𠮷太"],
  ])("%s → %s", (name, expected) => {
    expect(initials(name)).toBe(expected);
  });
});

describe("the colour", () => {
  // Pinned: another hash would recolour everyone, and the guide screenshots.
  test.each([
    ["Dirk Mertens", "violet"],
    ["Mertens Dirk (IT)", "orange"],
    ["Sabine Krüger", "indigo"],
    ["Anna Huber", "orange"],
    ["Jonas Weber", "green"],
    ["Özlem Ünal", "pink"],
    ["admin", "indigo"],
  ])("%s is always %s", (name, colour) => {
    expect(avatarColour(name)).toBe(colour);
    expect(avatarColour(` ${name.normalize("NFD")} `)).toBe(colour);
  });

  test("a person's avatar has the palette's tint and text in every size", () => {
    for (const size of ["bar", "comment"] as const) {
      const { container } = render(
        <Avatar name="Dirk Mertens" displayName="Dirk Mertens" size={size} />,
      );
      const classes = container.firstElementChild?.className.split(" ") ?? [];
      const colour = PALETTE_CLASSES[avatarColour("Dirk Mertens")];
      expect(classes).toEqual(
        expect.arrayContaining([
          colour.fill,
          colour.text,
          ...(size === "bar" ? ["size-9", "text-[13px]"] : ["size-7", "text-xs"]),
        ]),
      );
      expect(classes).not.toContain("bg-accent-tint");
      cleanup();
    }
  });

  test.each([
    ["a stand-in for the name", { name: "Sie", displayName: null }, "SI"],
    ["no display name given", { name: "Gast" }, "GA"],
    ["no letter or digit", { name: "(-)", displayName: "(-)" }, ""],
    ["no name", {}, ""],
  ])("%s keeps the neutral look", (_, props, letters) => {
    const { container } = render(<Avatar {...props} size="comment" />);
    const avatar = container.firstElementChild;
    expect(avatar?.className.split(" ")).toEqual(
      expect.arrayContaining(["bg-accent-tint", "text-accent"]),
    );
    expect(avatar?.textContent).toBe(letters);
    expect(avatar?.querySelector("svg") === null).toBe(letters !== "");
  });
});

describe("the top bar", () => {
  const drawn = (button: HTMLElement) => button.querySelector<HTMLElement>("[data-avatar]");

  test("a named person: initials first in the button's name, and their colour", async () => {
    const name = "Mertens Dirk (IT)";
    await renderApp({ session: session({ user: { id: "u1", displayName: name } }) });
    const button = await screen.findByRole("button", { name: `MD – Angemeldet als ${name}` });
    expect(button.textContent).toBe("MD");
    expect(drawn(button)?.dataset.avatar).toBe(avatarColour(name));
  });

  test("a name without letters: the icon, and no initials in the button's name", async () => {
    await renderApp({ session: session({ user: { id: "u1", displayName: "(-)" } }) });
    const button = await screen.findByRole("button", { name: "Angemeldet als (-)" });
    expect(within(button).queryByText(/./)).toBeNull();
    expect(button.querySelector("svg")).not.toBeNull();
  });

  test("an account without a display name shows its id in the neutral look", async () => {
    await renderApp({ session: session({ user: { id: "u-dirk", displayName: null } }) });
    const button = await screen.findByRole("button", { name: "UD – Angemeldet als u-dirk" });
    expect(drawn(button)?.dataset.avatar).toBe("neutral");
  });

  test("the public demo's visitor keeps the neutral look", async () => {
    await renderApp({ session: VISITOR_SESSION, methods: PUBLIC_DEMO });
    const button = await screen.findByRole("button", { name: "GA – Angemeldet als Gast" });
    expect(drawn(button)?.dataset.avatar).toBe("neutral");
  });
});
