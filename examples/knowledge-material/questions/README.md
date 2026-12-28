# The questions

Written down on 2026-12-28, before the first reader or search ran on the material, and **not changed since**: the
measurement of [#658](https://github.com/c4visual/c4visual/issues/658) forbids it, and a changed question makes every
number worthless. The commits show the order: the term pairs first, before any page existed, then these files.

- `terms.csv`: 200 pairs of general business terms, German and English. General means that they would stand in any
  dictionary for an ERP; none was chosen for a question.
- `questions.json`: 70 German questions as a person who is stuck would type them. Whoever wrote them had only a line on
  each situation and never saw the pages, so they do not repeat the pages' words.

| `group` | Count | What it is |
|---|---|---|
| `code` | 15 | holds an exact code or name |
| `german` | 20 | the answer stands on a German page |
| `english` | 25 | the answer stands on an English page |
| `none` | 10 | the material has no answer |

`page` is the page that answers: a file below this folder, behind `#` the page of a PDF file, the slide, or the
table of the dictionary. `also` names a second page that says the same (the manual in the other language) and counts
as found, too. `questionEn` is the same question as an AI client would pass it on in English; it is used by the
one candidate that measures this, never by the others.
