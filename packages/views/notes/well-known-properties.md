# Well-known properties

- `ElementFacts.portfolio` (`portfolioFields` of `@c4visual/model`): the element's well-known
  properties for the section "Betrieb und Portfolio". `details` still lists every property as
  written (the live previews read it); `freeDetails(facts)` is `details` without the properties
  the portfolio shows.
- `ViewFilters.lifecycles` and `criticalities`: systems whose `portfolioValue` of the key is one
  of the values pass (a system without the property does not); other kinds are not affected, like
  `systemCategories`. `test/portfolio.test.ts` covers both.
