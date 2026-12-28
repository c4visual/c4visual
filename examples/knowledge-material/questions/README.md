# The questions

`questions.json` and `terms.csv` were written down on 2026-12-28, **before the first search ran on the material**, the
other two files later (below). None was changed since: the measurement of
[#658](https://github.com/c4visual/c4visual/issues/658) forbids it, and a changed question makes every number worthless.

How they came about, in the order of the commits:

1. The pairs of terms, before any page existed.
2. A first list of 70 questions. Whoever wrote them had only a line on each situation and never saw the pages, so they
   do not repeat the pages' words.
3. The final list, after the owner decided to ask the questions among many thousand pages of real documentation. Nothing
   had been searched yet. Each question was checked against that documentation: where a real page answered it just as
   well, the question got a detail that only our page explains (a few of these were written with the page at hand), and
   questions without an answer that a real page does answer were replaced. 20 questions on crowded and cryptic names
   came in.

- `terms.csv`: 200 pairs of general business terms, German and English. General means that they would stand in any
  dictionary for an ERP; none was chosen for a question.
- `questions.json`: 90 German questions as a person who is stuck would type them.

| `group` | Count | What it is | Target |
|---|---|---|---|
| `code` | 15 | holds an exact code or name | first 3: all 15 |
| `german` | 20 | the answer stands on a German page | first 5: 18 |
| `english` | 25 | the answer stands on an English page | first 5: 20 |
| `names` | 20 | a short name that stands in hundreds of tables, a name with a slash, a dot, a prefix or `__c`, a company's own name beside a similar one of the vendor; the last four ask in German for an English page while German pages use the same words | first 5: 16 |
| `none` | 10 | the material has no answer | recorded |

`page` is the page that answers: a file below this folder's parent, behind `#` the page of a PDF file, the slide, or
the table of the dictionary. `also` names a second page that answers as well and counts as
found, too. In the group `german` only German pages count, on purpose: the English manual says the same, but the target is
about finding the German page. `questionEn` is the same question as an AI client would pass it on in English; it is used by the
one candidate that measures this, never by the others.

`fresh-questions.json` holds 40 more, 15 with the answer on a German page and 25 on an English one. The first results on the 90 had shown that
the way of joining words and the search model decides, and two ways were added knowing those results. So the 40 were
written afterwards, by someone who had only the pages: not the 90 questions, no result and not the ways of searching.
They were checked against the real documentation, five were written again, and they were fixed before their one run.

`last-questions.json` holds 40 more, again 15 and 25, for the one last run after the model and the way of joining were chosen.
They were written in the same way, were not read before that run, and are in no result that a choice was made on. Three of the
25 "English" ones are about the MES, whose German manual says the same; its page counts as well (`also`).
