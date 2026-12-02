import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test } from "vitest";
import { Segmented } from "../src/features/views/ui/panel";

function Example() {
  const [value, setValue] = useState<"one" | "two">("one");
  return (
    <Segmented
      label="Display"
      value={value}
      onChange={setValue}
      options={[
        { value: "one", label: "One" },
        { value: "two", label: "Two" },
      ]}
    />
  );
}

test("keyboard selection moves the pressed state used by the forced-colors outline", async () => {
  const user = userEvent.setup();
  render(<Example />);
  const one = screen.getByRole("button", { name: "One", pressed: true });
  const two = screen.getByRole("button", { name: "Two", pressed: false });
  expect(one.classList.contains("c4v-segment")).toBe(true);
  expect(two.classList.contains("c4v-segment")).toBe(true);
  one.focus();
  await user.tab();
  expect(document.activeElement).toBe(two);
  await user.keyboard("{Enter}");
  expect(screen.getByRole("button", { name: "Two", pressed: true })).toBe(two);
  expect(one.getAttribute("aria-pressed")).toBe("false");
  await user.tab({ shift: true });
  await user.keyboard(" ");
  expect(screen.getByRole("button", { name: "One", pressed: true })).toBe(one);
});
