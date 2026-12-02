# Interview proposal list display hints

The existing open EditParamsSchema record permits response-only processName/laneName/performerName
strings on a list item's operation summaries. Semantic process/lane/performer params remain their
original keys/IDs. No request/schema shape is widened and canonical operation-batch summaries remain
unchanged: server decoration comes only from verified retained architecture evidence and is never
used as operation input or consent/recovery evidence. Missing historical names are optional; clients
must not invent them. See apps/server/CLAUDE.md and docs/design/README.md.
