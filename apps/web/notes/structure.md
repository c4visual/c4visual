# Structure

```
index.html, public/      HTML entry, favicon
tsr.config.json          route generation options, shared by the Vite plugin and `tsr generate`
playwright.config.ts, e2e/   Playwright E2E suite (see E2E)
vite-plugins/            same-origin-fonts.ts: the build fails on a font URL to another origin;
                         font-license-guard.ts: it fails on a font file under an unchecked license
                         (see Editor, "Font license guard");
                         editor-bundle-guard.ts: it fails on editor code in the initial bundle or
                         an editor chunk or worker beyond its gzip budget (see Editor)
src/
  main.tsx               entry: imports the IBM Plex fonts, applies the stored theme, builds i18n,
                         query client, router
  app.tsx                <App>: i18n → TanStack Query → theme → branding → audience → router
  router.ts              createAppRouter({ queryClient, history? }), router type registration
  routes/                TanStack Router file routes (see Routes)
  generated/             route-tree.gen.ts, committed, never edited (biome ignores it)
  components/ui/         shadcn: button, dialog, command, dropdown-menu, popover (adapted to the
                         tokens); dropdown-menu-search.tsx (usePickerSearch: the long menus'
                         search field, moved here); avatar.tsx (Avatar, initials, avatarColour: the
                         one avatar of the top bar, the Gespräch and the participant's page; the
                         colour is a hash of the display name onto PALETTE_COLOURS, neutral for a
                         stand-in name)
  components/shell/      app shell: sidebar, top bar, ref switcher, search, mode switcher,
                         DE/EN, theme toggle, avatar + account menu, command palette, page
                         header, status pages (not found, error, no access), route-announcer.tsx
                         (RouteAnnouncer: the page change for screen readers); last-ref.tsx
                         (LastRefProvider, useRememberRef, useLastRef), signed-in.tsx
                         (useSignInWhenSessionEnds, RefFreeLayout: the pages without a ref)
  components/auth/       sign-in page (OIDC redirect, local admin form)
  components/            changed-note.tsx (ChangedNote, Changes, usePause: what somebody else has
                         changed since a person saw it), leave-dialog.tsx (LeaveDialog: the one leave and discard dialog of the
                         process editor, the Editor and the forms' DiscardDialog), dialog-parts.tsx (DialogSection,
                         DialogNote: a dialog's labelled sections and neutral notes)
  features/views/        shared by the view pages: compiled.ts (compiledQuery/useCompiled: model +
                         diagnostics + stepSequences + bpmnCoverage of a ref, the one model query
                         per ref; workspaceFileQuery; commitWorkspaceQuery and commitFilesQuery, every file at a
                         commit), use-view-graph.ts (useViewGraph,
                         viewAudience), worker/ (the view worker), text.ts (usePlainT, enumLabel,
                         and re-exported from names.ts, which has no React so the working-copy
                         worker can render: Translate, dslPath, nameOf, qualifiedName),
                         view-frame.tsx (StateMessage, DiagramPanel with its `toolbar` row,
                         canvasHeight, useOpenView), ui/panel.tsx (Panel, Segmented, Chip: its severity tones
                         are diagram-ui's SEVERITY_CHIP; SEVERITY_TEXT, Kpi, Label); the
                         finding cards: findings.ts (landscapeFindings,
                         findingCategory, findingTarget; no React), finding-cards.tsx
                         (FindingCards, FindingLink); "Präsentieren" (the focus mode
                         of 2026-11-16): presentation.tsx (PresentationFrame, PresentButton,
                         usePresenting, usePresentationEnd: the Fullscreen API, the in-window
                         fallback, inert, Esc), view-frame.tsx's PresentationBar; lib/fullscreen.ts
                         (usePortalContainer: the dialog, dropdown and popover portals go into
                         the full-screen element while presenting)
  features/landscape/    landscape page, search params (comparisonSearch), drill-down (isGhost), KPIs,
                         "Auffälligkeiten" under L0; the filter bar: filters.ts
                         (FilterSearch, parseFilterSearch, filterSearch, withoutFilters,
                         viewFilters, filterOptions; no React), filter-bar.tsx (LandscapeFilterBar)
  features/process-journey/  process list, journey page, BPMN task data (journey-data.ts), called-process-findings.ts; the
                         header's editor entry: journey-access.ts (journeyEditAccess, no React); the
                         step links of a process without BPMN (see Guided edits):
                         step-links.ts (stepLinkEntry, stepLinkAccess, stepLinkOperations; no React),
                         step-link-edit.tsx (StepLinkEdit, on useSectionEdit)
  features/process-edit/ the process editor page (see Process editor): process-edit-page.tsx
                         (puts the parts together), loaded-diagram.ts (PageDiagram and its pure
                         transitions, usePageDiagram, useLoadedCompiled, useNewDiagram),
                         process-diagram-editor.tsx (ProcessDiagramEditor: both panels),
                         save-bar.tsx, page-notes.tsx, use-process-save.ts (useProcessSave),
                         use-process-rebase.ts (useProcessRebase), use-call-redraws.ts
                         (useCallRedraws),
                         access.ts (processEditAccess), process-edit-search.ts, process-modeler.tsx
                         (the lazy modeler surface), held-session.ts (useHeldSession: the page
                         keeps its last session when it ends), diagram-interchange.ts, new-diagram.ts
                         (diagramEntry, newDiagramPath, rebasedDiagramPath, newDiagramTemplate); the linking panel: link-panel.tsx, step-link-form.tsx
                         (StepLinkForm; its search is components/ui/dropdown-menu-search.tsx,
                         usePickerSearch), link-options.ts
                         (linkOptions, STEP_LINK_FIELDS: the one list of a step's link fields),
                         link-words.ts (a step's links and changes in words, also the review's),
                         link-working-copy.ts
                         (useLinkWorkingCopy), drawing.ts (useDrawing), call-activity.ts (redrawForCalls); "Neues Werkzeug…"
                        : new-tool.ts (newToolId, newToolBatch, withToolId,
                         localSystemKey; the replay's ToolReplay, toolReplay, replayedLink,
                         replayedToolBatch), new-tool-dialog.tsx (NewToolDialog); lane-roles.ts
                         (mappedLane, laneTasks); live-findings.ts (liveFindings,
                         orphanedLinks); the save: save.ts (pure:
                         processSaveMode, orphanOperations, processFileChanges, the request
                         bodies, diagramChanges, unsavedCounts, linkChanges, laneChanges,
                         saveAnswer and SaveSnapshot), diagram-names.ts (pure, changedFlows, typeName, nodeName, itemText, flowText, namedList,
                         flowsSentence, NAMED_LIMIT, NameWriter and plainName; also for
                         the review's sentences), diagram-sentence.tsx (idMarks, BPMN_ID_CLASS:
                         the sentences' names with their BPMN ids in Expert mode),
                         save-prepare.ts (prepareProcessSave), save-dialog.tsx
                         (ProcessSaveDialog), rebase-dialog.tsx (ProcessRebaseDialog,
                         diagramRebase, diagramMeanwhile), proposal-author.ts (useProposalAuthor),
                         new-in-proposal.ts (openProposalsQuery, newInProposal,
                         useNewInProposal: the header's "neu" chip)
  features/masterdata/   object view and Datenhoheitsmatrix (matrix-table.tsx: scrolls in its
                         panel, header row and first column frozen; matrix-filters.tsx:
                         search, only leading systems, column order; matrix-search.ts:
                         their URL params; matrix-axes.tsx: the three matrices' full-width
                         columns, two-line headings, chevrons and „Zeilen: … | …“)
  features/capabilities/ capability heatmap page; "Was auffällt": insights.ts
                         (capabilityInsights; no React)
  features/element/      element panel, element page (their facts: `elementFacts` of @c4visual/views);
                         the palette's "Elemente": palette-elements.ts (paletteElements,
                         no React), element-command.tsx (ElementCommandGroup)
  features/my-area/      Mein Bereich (KeyUser design): my-area-data.ts (departmentArea,
                         masterDataGroups, myAreaDepartment), the page and its
                         search (it mounts features/edit's EditPanel, NewProcessDialog and
                         "Pflege ändern"; a Medienbruch card's "Datenfluss erfassen" opens the
                         panel's "Daten fließen anders"); usage-edit.tsx (UsageEdit: "Wer nutzt
                         was" in edit mode)
  features/catalog/      Architektur: catalog-tree.ts (catalogTree, CATALOG_GROUPS, catalogEntryOf,
                         partCounts, partOwnerOf), catalog-tree-panel.tsx (CatalogTreePanel,
                         GROUP_LABELS),
                         catalog-overview.ts (catalogOverview), catalog-overview-panel.tsx
                         (CatalogOverviewPanel), the catalog page; the tabs and the two tables
                         (see Architektur: the tables): architecture-tabs.tsx
                         (ArchitectureTabs), interfaces-page.tsx (InterfacesPage, CSV_TYPE),
                         process-matrix-page.tsx (ProcessMatrixPage), tables-search.ts (the
                         routes' search params and the views' filters; no React), table-texts.ts
                         (the cells' texts and the CSV rows; no React)
  features/demo/         "Beispielunternehmen laden" (see Beispielunternehmen laden):
                         demo-load.ts (offersDemo, demoProblem, DemoProblemKey,
                         demoMayHaveWritten; no React), demo-load-dialog.tsx (useOffersDemo,
                         DemoLoadAction, DemoLoadDialog)
  features/start/        "Eigenes Unternehmen anlegen" (see Beispielunternehmen laden):
                         start-workspace.ts (offersOwnStart, companyName, companyNameProblem,
                         startProblem; no React), start-workspace-dialog.tsx
                         (useOffersOwnStart, StartWorkspaceAction, StartWorkspaceDialog)
  features/diagnostics/  diagnostics list (see Review): render.ts (the one diagnostic renderer:
                         diagnosticLabels, diagnosticMessage, countSeverities), delta-table.tsx
                         (DeltaTable, deltaRows, MAX_DELTA_ROWS: the findings delta of the save
                         dialog and the proposal review page), DiagnosticsTable,
                         SeverityCountChips (severity.tsx), diagnosticsQuery, the page
  features/upload/       upload dialog (see Review): UploadProvider/useUpload/UploadButton,
                         canUpload, UploadCommandGroup (palette), files.ts, errors.ts,
                         propose.ts (uploadMode, proposeUploadRequest), interview-target.ts
                         (openInterviewProposalsQuery)
  features/export/       views and tables as files: the menus, Excel and CSV, dbt; downloadBlob, the one download path
  features/import/       "Aus Tabelle übernehmen" (see Review): access.ts (canImport,
                         importMode), file.ts (IMPORT_ACCEPT, importFormat, readImportFile), errors.ts
                         (importProblem, changedPreview), rows.ts (sheetRows, canToggle, isTaken,
                         withRowTaken, submitBlock, messageParams, issueParams, issueKey,
                         infoKey, changeValueText, importProposalTitle; no React), templates.ts
                         (templateUrl: the links "Vorlage herunterladen (.xlsx · .csv)", the
                         open ref's template in the UI language, built on the `importTemplate`
                         route), import-provider.tsx (ImportProvider, useImport,
                         ImportButton), import-dialog.tsx (ImportDialog), import-moved-dialog.tsx
                         (ImportMovedDialog)
  features/proposals/    "Prüfung" (see Prüfung): review-tabs.tsx (ReviewTabs), tab Vorschläge:
                         proposal-list-page.tsx (FilterSelect),
                         proposal-list-search.ts (search, defaults per audience, the requests and
                         their merge), proposal-text.ts (status chips, origin labels),
                         proposal-line.ts (a row's second line, no React) and
                         proposal-line-text.tsx (ProposalLineText, When),
                         counter-change.ts and counter-change-dialog.tsx (CounterChangeDialog,
                         CounterChangeLine: "Gegenänderung vorschlagen"),
                         author-rights.ts (changesAsAuthor: the creator changes, refreshes and
                         withdraws a proposal as its author, never an interview proposal),
                         my-proposals-panel.tsx ("Meine Vorschläge", MyProposalsPanel),
                         my-proposals.ts (its rows and row rules, no React), queries.ts
                         (PROPOSALS_QUERY_KEY, proposalListQuery, listEveryProposal,
                         myProposalsQuery, proposalQuery, proposalCommentsQuery,
                         proposalReviewQuery, proposalConflictsQuery, refreshPreviewQuery,
                         MY_PROPOSALS_LIMIT, invalidateClosedProposal,
                         invalidateEditedProposal, invalidateRefreshedProposal, reloadProposal,
                         proposalActivityQuery,
                         PROPOSAL_ACTIVITY_QUERY_KEY, PROPOSAL_ACTIVITY_INTERVAL, activityCount,
                         markProposalRead, refreshListsOnActivityChange),
                         activity-badge.tsx (the nav badge: useProposalActivityCount,
                         ActivityBadge, activityLabel),
                         proposal-review-page.tsx (the review page and its slots),
                         review-panel.tsx (ReviewPanel, a panel's header row and body, also the
                         comparison page's), field-row.tsx
                         (the one field-change renderer, FieldRow, also the upload
                         preview's; `narrow`: the edit panel's 112px labels; FieldLine, the save
                         dialog's sentence; ScaleRow and ScaleLine, a changed value scale in
                         the same two looks), element-changes.tsx (ElementChangeList, changeKeys: the chips
                         per change group and the field lines of the upload preview, with its
                         added elements' snapshots, and the edit panel's ÄNDERUNGEN;
                         the diff's value scales as one more group),
                         proposal-review.ts (mergeCheck,
                         mergeReason, viewsRef, deltaSourceRefs, field lines, no React),
                         proposal-conversation-panel.tsx (the Gespräch:
                         ProposalConversationProvider, useProposalConversation,
                         conversationSlots), proposal-conversation.ts (its rules, no React), the
                         actions: proposal-actions.ts (proposalActions,
                         showsSwitchModeHint, mergeRequest,
                         editRequest, actionProblem, validReason, validTitle, no React),
                         proposal-action-buttons.tsx
                         (ProposalActions, ProposalActionsProvider, ProposalActionNotice),
                         proposal-action-dialogs.tsx (MergeDialog, DeclineDialog,
                         WithdrawDialog, EditTextsDialog),
                         the refresh: proposal-refresh.ts (refreshMode,
                         showsStaleNotice, refreshRequest, takesSideOnly, conflictChoices,
                         choiceHint, initialStates, conflictResolutions (with the contract's
                         hasConflictMarkers), isValidUnicode, refreshProblem, refreshVerdict,
                         introducedErrorsOf, isCompileErrors,
                         NAMED_ERRORS, RefreshHeads, RefreshSend, no React),
                         refresh-errors.tsx (NewErrorList, errorSource: the new errors of a
                         refresh, named),
                         proposal-refresh-buttons.tsx (RefreshMergeAction,
                         RefreshStaleNotice, proposalRefreshSubject),
                         proposal-refresh-dialog.tsx (RefreshDialog, RefreshSubject,
                         RefreshSubjectKind, SubjectQuery, subjectQuery: proposals and
                         scenarios share it),
                         conflict-text-editor.tsx (ConflictTextEditor: Monaco or a textarea),
                         conflict-compare-editor.tsx (the lazy Monaco diff editor, with
                         DIFF_EDITOR_OPTIONS of editor-session.ts),
                         review-slots.tsx (PROPOSAL_REVIEW_SLOTS: the slots the route passes);
                         the redaction: proposal-redact.ts (isRedacted,
                         REDACTED_TEXT_KEYS, canRedact, redactableFields, redactErrorKey, no
                         React), proposal-redact-panel.tsx (RedactLine);
                         "Änderungen im Ablauf": process-changes.ts (reviewedProcesses,
                         processChanges, changeCounts, linkWords, no React),
                         process-changes-panel.tsx (ProcessChangesSlot, reviewTasks,
                         otherText);
                         tab Lokale Elemente: local-elements.ts (localReviewQueue,
                         localReviewCount, groupsOf, referenceKinds, findingCodes, canReviewLocal,
                         parseLocalElementsSearch, no React), local-elements-page.tsx
                         (LocalElementsPage, LocalElementActions, LocalActionsContext),
                         local-review-actions.tsx (useLocalReviewActions: both actions and
                         the open dialog); "In den Katalog übernehmen":
                         promote-local.ts (relatedLocals, catalogFiles, defaultCatalogFile,
                         takenCatalogIds, freeId, promoteIdState, initialPromoteForm,
                         promoteOperations, declaresOwner, no React), promote-local-dialog.tsx
                         (PromoteDialog; KeyChanges, Findings, also the map's);
                         "Vorhandenem Element zuordnen": map-local.ts (mapTargets,
                         initialMapTarget, mapOperation, rewrittenReferences,
                         localReferenceText, no React), map-local-dialog.tsx (MapDialog);
                         both dialogs' submit: review-submit.tsx (reviewBlockers,
                         reviewProposalTitle, ReviewProposalSection, ReviewFooter,
                         ReviewProblem, ReviewSent, expertSubmitModes, reviewSubmitRequest);
                         operation-dialog.tsx (OperationDialog: previews and sends one
                         operation, for the process page's archive, delete and hand-off dialogs)
  features/editor/       the Expert DSL editor (see Editor): editor-page.tsx, access.ts
                         (editorAccess), editor-search.ts, editor-files.ts, working-copy-store.ts,
                         editor-tabs.ts, file-tree-model.ts, file-tree.tsx, file-tabs.tsx,
                         file-dialogs.tsx, reload-stash.ts, editor-drafts.ts, use-editor-drafts.ts
                         and draft-notes.tsx (the drafts), note.tsx (Note), queries.ts
                         (workspaceQuery, useBaseSide), save.ts (canSave, saveTarget,
                         saveRequest, proposalCommitRequest, createProposalRequest,
                         proposalTitle, canPropose, saveCheck, findingsDelta, committedStore,
                         answersStore, changedSince, editorSaveKey, saveProblem),
                         save-dialog.tsx (SaveDialog), rebase.ts (planRebase,
                         rebaseStore, resolutionsFor), rebase-dialog.tsx (RebaseDialog,
                         ConflictRow, FileChoice: the segmented control of versions),
                         preview.ts and live-preview.tsx (the live preview), findings-delta.ts
                         and diagnostics-panel.tsx (the diagnostics panel), monaco/ (the lazy
                         surface; language-features.ts, the client's Monaco half),
                         language-client/ (lsp-client.ts, the protocol half;
                         declaration-tracker.ts; browser-connection.ts), quick-open.tsx
                         (QuickOpen, Ctrl+P), source-link.tsx (SourceLink, OpenInEditorButton:
                         the links into the editor; no Monaco)
  features/account/      the API token page (see Account): api-tokens-page.tsx,
                         create-token-dialog.tsx, revoke-token-dialog.tsx, api-tokens.ts (token
                         state, dates, setup lines), errors.ts (tokenProblem), problem-text.ts,
                         queries.ts (apiTokensQuery, useCreateApiToken, useRevokeApiToken)
  features/admin/        the Administration pages (see Administration): admin-page.tsx
                         (AdminPage, useIsAdmin, AdminNote,
                         useReloadSessionWhenForbidden), role-mappings-page.tsx
                         (DepartmentCell, useMainDepartments, useMainTakenIds,
                         useMappingRole),
                         add-mapping-dialog.tsx, remove-mapping-dialog.tsx, role-fields.tsx
                         (RoleFields: ROLLE, ABTEILUNG, ANDERE ABTEILUNG of both add dialogs;
                         departmentFocus, INPUT), role-mappings.ts (departmentChoices,
                         lookUpDepartment, takenDepartmentIds, mappingProblem,
                         departmentProblems, formProblems, typedDepartmentProblem,
                         mappingDepartment, removalNotes),
                         role-assignments-page.tsx, add-assignment-dialog.tsx,
                         remove-assignment-dialog.tsx and role-assignments.ts (sortAssignments,
                         sortUsers, userOption, assignmentProblem, unassignNotes),
                         person-access-page.tsx and person-access.ts (PeopleSearch,
                         parsePeopleSearch, personRoles, personTokens),
                         audit-page.tsx and audit.ts (AuditSearch, auditQuery, auditWhat,
                         auditCommits, auditPaths, auditPerson), all-tokens-page.tsx,
                         revoke-any-token-dialog.tsx, revoke-all-tokens-dialog.tsx and
                         all-tokens.ts (ownerName, sortAllTokens, filterAllTokens, tokenCounts; revokeAllOffers; TokenTable is exported),
                         queries.ts (roleMappingsQuery, USER_ACCESS_QUERY_KEY,
                         userAccessQuery,
                         useCreateRoleMapping, useDeleteRoleMapping, AUDIT_QUERY_KEY,
                         auditEventsQuery, allApiTokensQuery, useRevokeAnyApiToken,
                         useRevokeUserApiTokens, roleAssignmentsQuery, useCreateRoleAssignment,
                         useDeleteRoleAssignment)
  features/edit/         the plumbing of every guided form (see Guided edits): operations.ts
                         (checkOperations, failedField), use-edit.ts (useEditPreview,
                         useEditSubmit, editPreviewQuery), preview-text.ts (summaryText,
                         editPreviewText, suggestedTitle, shownSummaries, sectionChangeLine),
                         errors.ts (editProblem, editProblemText), submit.ts (editSubmitModes,
                         request bodies), labels.ts;
                         the panel "Änderung vorschlagen" (see Guided edits): edit-panel.tsx
                         (EditPanel, EditPanelOpen; ProblemNote, ErrorNote, blocker, also the
                         sections' and the journey's step-link form's), panel-access.ts
                         (editPanelAccess), edit-form.ts (EditFormProps, EditFormDefinition,
                         EditRemainsInput),
                         edit-forms.ts (EDIT_FORMS), fields.tsx (LABEL, fieldClass, FieldError,
                         choiceClass), forms/ (description.ts: describableElements,
                         descriptionOperations; description-form.tsx: DescriptionForm,
                         DESCRIPTION_FORM; "Daten fließen anders": data-flow.ts
                         (MEDIENBRUCH, DATA_FLOW_HOWS, HOW_PROTOCOLS, dataFlowFromFinding,
                         dataFlowOperations, addressedMedienbrueche, keptMedienbrueche),
                         data-flow-form.tsx (DataFlowForm, DATA_FLOW_FORM,
                         suggestedDataFlowName); "Wir nutzen ein Werkzeug, das fehlt":
                         local-tool.ts (LOCAL_TOOL_KINDS, localToolKindFields, localToolUsers,
                         localToolOperations), local-tool-form.tsx (LocalToolForm, LOCAL_TOOL_FORM);
                         maintenance.ts: maintainableGroups, maintainedKeys, maintenanceOperations,
                         leavesNoDepartment, addableSections; maintenance-form.tsx: MaintenanceForm,
                         MAINTENANCE_FORM; roles-usage.ts: RoleDraft, roleDrafts, newRoleDraft,
                         parseCount, rolesUsageOperations, roleFieldOf, usageOptions,
                         USAGE_KINDS, removedRoleOf, brokenLanes); the section edit modes:
                         section-edit.tsx (useSectionEdit, SectionEditFooter, SectionEdit,
                         SectionForm, SectionErrorNote, sectionErrors, SectionSentLine,
                         SectionOpenForm); "only one form is open": one-form.tsx
                         (useOneFormHost, OneFormProvider, useOneForm, useOpenForm,
                         OpenFormEntry, DiscardDialog);
                         "Neuer Prozess": new-process.ts (newProcessId,
                         newProcessOperations, newProcessDiagram, newProcessProposal,
                         suggestedProcessId, no React),
                         new-process-dialog.tsx (NewProcessDialog)
  features/documents/    the page of a document with its print, versions and approval,
                         „Anleitungen“, the search, what a change touches
  features/document-editor/ writing a document (see [writing-documents.md](writing-documents.md)): the
                         visual editor, its dialogs, the AI draft
  features/test-cases/   the page of a process's test cases
  features/word-import/  „Word-Dateien einbringen“: page, table, the queue of files (use-word-
                         import.ts), the save (saving.ts)
  features/reader-reports/ „Stimmt nicht oder fehlt?“ and the cards of those who answer
  features/process-comments/ comments on a process and its steps: rail, popover, page
  features/waiting/      „Zu erledigen“: the page and the panel in Mein Bereich
  features/knowledge/    documentation from outside: a source's page and search, tables, files,
                         websites and wikis
  features/kpis/         KPIs, reports, coverage and lineage
  features/portfolio/    the overview of the roadmap views
  features/interviews/   the interview assistant (see its own notes)
  features/oauth/        the consent page of the MCP sign-in
  features/scenarios/    scenarios and snapshots (see Scenarios and snapshots):
                         scenarios.ts (canManageRefs, refSlugOf, REF_GROUPS, refGroups,
                         compareTarget, snapshotSource, scenarioSlug, nameProblem, writeProblem,
                         snapshotDate, snapshotTakenAt, Comparison, comparisonOf, FORK_CHOICE,
                         CompareChoices, compareChoices; no React), queries.ts (compareQuery,
                         commitModelQuery, useComparison, useMainCommitsSinceFork,
                         openTargetProposalsQuery, refCreated, scenarioArchived), ref-search.ts
                         (RefSearch, parseRefSearch, parseCompare, otherRefSearch,
                         useOtherRefSearch: `compare` on every page at a ref),
                         change-overlay.tsx (ChangesSearch, searchFlag, parseChangesSearch,
                         useRefCompare, useChangeOverlay, ShowChangesButton,
                         ChangeOverlayProblem: "Änderungen zeigen" on the landscape, the
                         journey and the Stammdaten map),
                         comparison-chip.tsx (CHANGES_PANEL_ID, refKindWord, comparisonBase,
                         useComparisonChip, ComparisonChip: the top bar's chip),
                         comparison-panel.tsx (ComparisonPanel, comparisonProblem: the side list
                         with "Vergleichen mit"), create-ref-dialogs.tsx (CreateScenarioDialog,
                         CreateSnapshotDialog, RefDialogHeader, ProblemNote),
                         archive-scenario-dialog.tsx (ArchiveScenarioDialog), fork-notice.tsx
                         (ScenarioForkNotice: the fork notice PageHeader renders),
                         propose-scenario-dialog.tsx (ProposeScenarioDialog),
                         scenario-proposal-note.tsx (ScenarioProposalNote: the scenario note
                         PageHeader renders, with "Vorschlag nachziehen"),
                         scenario-follow.ts (canFollow, followRequest, followProblem),
                         propose-scenario.ts (nothingToPropose,
                         proposeProblem, scenarioNoteOf, scenarioProposalQuery in queries.ts)
                         (ScenarioForkNotice: the fork notice PageHeader renders, with "Aus main
                         aktualisieren"; scenarioRefreshSubject), scenario-refresh.ts
                         (scenarioRefreshAction, scenarioRefreshRequest, scenarioRefreshProblem,
                         opensConflictDialog, SCENARIO_REFRESH_SOURCE; no React)
  features/working-copy/ the live compile of unsaved changes (see Editor, "Working copy"):
                         worker/ (the working-copy worker and its language server),
                         client.ts, use-working-copy.ts, language-texts.ts
  lib/api.ts             typed client on @c4visual/api-contract: callApi, ApiRequestError,
                         sessionQuery/refsQuery, refQueryKey, useSession/useRefs
  lib/auth.ts            sign-in/out on the contract's auth routes: requireSession, oidcLoginUrl,
                         useAuthMethods, useLocalLogin (SessionNotKeptError), useLogout,
                         browserNavigation; probeSession and adoptSession (a session again after
                         one ended)
  lib/drafts.ts          the editor's lasting drafts in IndexedDB (see Editor, "Drafts"):
                         StoredDraft, DraftAdapter, Drafts, guardDrafts, memoryDraftAdapter,
                         indexedDbDraftAdapter, browserDrafts; the signal between tabs:
                         DraftChannel, DraftSignal, NO_DRAFT_SIGNAL, DRAFT_CHANNEL,
                         channelDraftSignal; drafts-context.tsx (DraftsProvider,
                         useDrafts, SignOutGuard, useSignOutGuard, useSignOutGuardSlot)
  lib/download.ts        fileNamePart (a ref in a file name); a file the page builds is saved
                         with features/export's downloadBlob, the one download path
  lib/platform.ts        isApplePlatform/browserIsApple (userAgentData.platform, else
                         navigator.platform; the search field's ⌘ K hint): re-exported
                         from @c4visual/diagram-ui/platform, whose diagrams name the zoom key
                         with it
  lib/window-size.ts     useWindowSize: the window's inner size, following resize (the
                         diagram panel's height)
  lib/query-client.ts    createQueryClient: retry policy, a 401 anywhere resets the session
  lib/refs.ts            DEFAULT_REF ("main"), ref kind labels, short commit ids (shortCommit)
  lib/refusal.ts         refusalOf: a 403 `forbidden`'s reason (a bare scope: `token-scope`),
                         scope and paths, for the upload, the saves, the forms and the proposal
                         actions
  lib/relative-time.ts   relativeTime ("vor 20 Min.", "gestern", then the date; keys `time.*`) and
                         fullTime: the one "how long ago" of every page
  lib/version.ts         APP_VERSION (the root package's version; the BPMN exporterVersion)
  lib/zod-jitless.ts     what `zod` resolves to in the Vite build (see Rules: CSP)
  i18n/                  createI18n(locale), resolveLocale (choice → browser → session defaultLocale
                         → German), useLocale, <DocumentLanguage>, <WorkspaceLanguage>, typed keys
  preferences/           storage.ts (guarded localStorage, prefix "c4v."), audience mode per user
                         (audience.ts: defaultAudience, showsEditEntries, resolveAudience,
                         userPreferencesQuery, saveUserPreferences; audience-provider.tsx)
  theme/                 index.css (Tailwind entry), theme.ts + ThemeProvider, branding.ts +
                         BrandingProvider, BrandingValueProvider (see Branding; tokens.css and
                         fonts.css are diagram-ui's); page-title.ts (usePageTitle,
                         useCurrentPage, pageTitle, pageText: the tab's title per page)
```

`src/index.ts` exports the setup other code can share without starting the app: `createI18n`,
`resolveLocale`, `detectLocale`, `DEFAULT_LOCALE`, the branding types, `DEFAULT_BRANDING` and the
branding helpers (`brandingFrom`, `brandAccentTokens`, `accentHoverOf`, `documentTitle`,
`PRODUCT_NAME`).
