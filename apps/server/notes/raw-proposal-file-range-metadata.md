# Raw proposal file-range metadata

Clean-open review files describe target -> simulated merge; Git may relocate a file when the
target renamed it. Optional ProposalReview.textFiles instead names the exact mergeBase -> head
paths/classifications, from one cached GitWorkspace.changedPaths call filtered to workspace
files. It reads no full workspace content and adds no compile, new route, write or authorization
right. The semantic files/diff/diagnostics and merge gate remain unchanged. The ETag is review.v3
so a legacy 304 cannot hide this metadata. Expert Files uses textFiles for that range; a legacy
clean-merge response without it disables the text action with an explicit reason. Head/merged
comparisons keep their original coherent paths. A real-Git REST regression proves a target A->B
rename and proposal edit: the merge changes B, raw commits contain only A, and textFiles names A.
