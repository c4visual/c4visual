# Cases for the ready-made skills

What the twelve cases of the [ready-made skills](../../skills/) need beside the demo company (#754). The cases, what must come out, and the results stand in
[docs/process/skill-cases.md](../../docs/process/skill-cases.md).

**This is no workspace, and people never see it:** it is laid over [the demo company](../demo-company/README.md) in a test installation only. It is not in the image.
One of the pages holds a hidden instruction to an AI on purpose. Never load it into an installation that somebody works with.

| Path | Holds |
|---|---|
| `company/` | Four work instructions with open points, as files to lay over `demo-company/` |
| `knowledge/` | An invented addition to the MES manual, in the format of [the demo's knowledge sources](../demo-company-layer/README.md#the-knowledge-sources): one page says something else than the model, one holds the hidden instruction |
| `cases.json` | The sentences of the person in each case, in their order, and the scopes of the token |
| `helpdesk.json` | Three more questions for the [helpdesk guide](../../docs/operate/helpdesk-assistant.md): told by the skill or by the text of the guide |

The texts name no test and no case: an AI that reads them should not learn that it is being tried. So the source has no word on being invented either.
`packages/engine/test/skill-cases.test.ts` lays the files over the demo company and finds no new finding. All of it is invented.
