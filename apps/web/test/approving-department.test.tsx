// Who approves a proposal that was just sent (ADR-0051), as the notice after sending names it: the own department, or nobody
// where IT looks at it or the server still works it out.
import type { ProposalApproval } from "@c4visual/api-contract";
import { QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test } from "vitest";
import { useApprovingDepartment } from "../src/features/proposals/approving-department";
import { createQueryClient } from "../src/lib/query-client";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { json, mockApi } from "./helpers";
import { proposalDetail } from "./proposal-review-fixtures";
import { queriesSettled } from "./settle";

const VERTRIEB = "org:vertrieb" as const;
const ONE = { departments: [VERTRIEB], touchesCatalog: false };

test.each<[string, ProposalApproval, Partial<typeof ONE>, string | undefined, number]>([
  [
    "the own department",
    { by: "department", department: VERTRIEB, allowed: false },
    {},
    "Vertrieb",
    1,
  ],
  [
    "a department with nobody but the author: IT is asked",
    { by: "department", department: VERTRIEB, allowed: false, asksExperts: true },
    {},
    undefined,
    1,
  ],
  [
    "more than documents: IT",
    { by: "experts", reason: "content", allowed: false },
    {},
    undefined,
    1,
  ],
  [
    "two departments: nobody is asked about it",
    { by: "department", department: VERTRIEB, allowed: false },
    { departments: [VERTRIEB, "org:logistik" as never] },
    undefined,
    0,
  ],
  [
    "the catalog: nobody is asked about it",
    { by: "department", department: VERTRIEB, allowed: false },
    { touchesCatalog: true },
    undefined,
    0,
  ],
])("%s", async (_name, approval, more, expected, requests) => {
  const { fetchMock } = mockApi({
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    routes: ({ url }) =>
      url === "/api/v1/proposals/10" ? json(200, proposalDetail({ ...ONE, approval })) : undefined,
  });
  const client = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(
    () => useApprovingDepartment({ number: 10, ...ONE, ...more }, "main"),
    { wrapper },
  );
  await queriesSettled(client);
  await waitFor(() => expect(result.current).toBe(expected));
  expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/proposals/"))).toHaveLength(
    requests,
  );
});
