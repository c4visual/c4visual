import { useLocation } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { type Areas, useAreas } from "./areas";

/**
 * The areas for a part of a page in which somebody may be writing: what was there when they came stays until they go to another page, also when an admin
 * switches the area off meanwhile (ADR-0055 §5: nobody loses what they are writing). What is switched on again is there at once. For whole pages `AreaGate`
 * does the same.
 */
export function useAreasOnArrival(currentRef: string): Areas {
  const now = useAreas(currentRef);
  const path = useLocation({ select: ({ pathname }) => pathname });
  const [arrived, setArrived] = useState({ path, areas: now });
  if (arrived.path !== path) setArrived({ path, areas: now });
  const { areas } = arrived.path === path ? arrived : { areas: now };
  return useMemo(
    () => ({
      isOn: (area) => now.isOn(area) || areas.isOn(area),
      off: now.off
        .split(" ")
        .filter((area) => areas.off.split(" ").includes(area))
        .join(" "),
    }),
    [now, areas],
  );
}
