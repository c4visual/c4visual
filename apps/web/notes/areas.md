# Areas that are switched off ([ADR-0055](../../../docs/adr/0055-areas-switched-off.md))

An admin can switch areas off that the company does not use: value streams, KPIs and reports, capabilities, comments on processes, knowledge about systems (`AREAS`, api-contract). **Off hides, for everybody and in
every mode. It is no permission,** deletes nothing, and the API, git, MCP, the editor and the findings stay as they are.

- **`lib/areas.ts` is the one place that decides.** `useAreas(currentRef).isOn("kpis")` asks; at a version of the demo company the answer is always yes. It comes from `Session.areasOff`, so it is known before the first page is
  drawn; absent means that nothing is off.
- **A new page** names its area in `AREA_OF_ROUTE`, or it does not compile. `core` is for what the areas rest on and for a page several of them share.
- **A kind of element** that only one area shows stands in `AREA_OF_KIND`. The palette's search for elements and the page of an element follow it (by its key, so the model need not be there).
- **An entry of the menu or the palette** says `area` in `components/shell/navigation.ts`.
- **`AreaGate`** (`components/shell/area-gate.tsx`, in the frame of `/r/$ref`) shows „Der Bereich … ist ausgeschaltet“ in place of the page. A page that is shown stays until it is left, since somebody may be
  writing on it.
- **Everything else** (a card, a column, a button on a page of another area, a group of the palette with a search of its own) asks `isOn` where it is drawn. What leads into an area goes. **What states a fact stays, as a name without a link:** a system still says that a report runs
  on it. A score is computed as before, or the command line and AI clients would say another number.
- **Links to elements** go through three parts that turn a name of an area that is off into plain text: `ElementLink` (`catalog/data-sources-page.tsx`), `KpiLink` (`kpis/kpi-table.tsx`) and the facts of an element
  (`element/shown-facts.ts`, which also leaves out a fact that names nothing else). A new list of elements uses one of them.
- **Where somebody writes on a page of another area** (the forms of „Mein Bereich“, the dialogs of „Wissen“) `useAreasOnArrival` (`lib/areas-on-arrival.ts`) keeps what was there when they came.
- **„Wissen“ on the page of a system is shared:** the company's own documents and the search in them stay, only what others wrote is the area. „Zu erledigen“ is filtered on the server (`waiting/service.ts`).
- **An area stands on the page „Funktionen“ only once all of it can be hidden** (`SWITCHABLE_AREAS`, api-contract; `features/admin/areas-page.tsx`). Its texts: `areas.names`, `admin.areas`.

Tests: `areas.test.tsx` (menu, palette, search, old links, an open page); `areas-elsewhere.test.tsx` (KPIs and capabilities on pages of others); knowledge in `knowledge-section.test.tsx`, `knowledge-search.test.tsx` and `apps/server/test/knowledge-updates.test.ts`.
