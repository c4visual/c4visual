# ADR-0056: An admin puts together a support file made of closed lists

- **Status:** Accepted (the owner agreed to the proposal on 2026-12-31)
- **Date:** 2026-12-31
- **Builds on:** [ADR-0001](0001-self-hosted-single-tenant.md) (each company runs its own), [ADR-0008](0008-roles-department-scope-oidc.md) (roles),
  [ADR-0021](0021-one-write-path.md) (the audit port), [ADR-0052](0052-readers-report-mistakes-without-a-name.md) (reports without a name)

## Context

When something fails, whoever helps needs the version, what works and what does not, and the last errors. The admin of C4visual is often not the person who runs the server and
cannot read its log. And a log cannot be passed on as it is: it has user ids, addresses and what somebody opened, and the text of an error of git, PostgreSQL or Node can name a
scenario, a file or a host.

## Decision

### 1. Numbers and words from closed lists, nothing else

An admin puts together a **support file**: versions, the state of the server, the database, the repository and the parts, what is set up, and the warnings and errors since the start.
**It holds only numbers, times and words from closed lists.** Never the text of an error that is not our own, a value of a setting, a name, an address, or anything of the architecture.

Of a warning or an error it has the level, when first and last, how often, our own fixed message, the class and code of the error, how a program ended, the pattern of the route, and the
place in our own bundle (`server.mjs:223344`). What is not in a list appears as "not listed", an unknown class as "Error". Nothing is cleaned: cleaning has to recognise every name, a list lets through only what it
knows.

- **The type closes it, not care.** The file is written from values that only one module can make (`Shown`). A text from elsewhere does not compile.
- **A test reads the source** and fails when a warning or error has a message that is not in the list.
- **For an anonymous route** (ADR-0052) only the day is told, neither the time nor, by its place between the others, what came before it. Another error of the same day, such as an outage of the database, can narrow the time down.

### 2. Nothing is sent and nothing is kept

The page shows the whole text first and downloads the very same. The app sends it nowhere, and there will be no button that does. The server keeps the warnings and errors for it in memory only, 100
different ones at most, and they are gone with a restart.

It does say something: which parts of C4visual a company uses, how large its disk and memory are, how many mails and jobs wait, and when something failed. The page, the file itself and the guide say so.

### 3. Admins, with a login session

Never an API token, not over MCP. **There is no entry in the audit log:** a new kind of entry needs a migration, and then no older version starts on the database any more. That is too much for a file
without data of the company. A line in the server log, at the level `info`, says who put one together.

### 4. A command for a server that does not start

Without its database the server signs nobody in, so the page cannot tell that the database is gone. `node support.mjs` in the image writes the same file, checks the database and the repository
itself, changes nothing, and with `--log` reads the container's log from its input. Every line of it is foreign and goes through the same lists. Whoever can run it can read everything on the
server anyway.

## Consequences

- Whoever helps does not learn which scenario or file it was about, nor git's own words. They ask for the one line of the log.
- A new warning or error needs its message in the list, a new route, part or variable is taken from where it is declared.
- How much there is (people, documents, the size of the repository) is left out: it would help with "slow", but it does say something about the company.

## Not chosen

- **Cleaning the log lines:** one form of a name that nobody thought of, and it is out.
- **Keeping the lines in the database or a file:** one more place with data to look after, for the case that a restart comes between; Docker keeps the log.
- **Sessions that survive without the database,** so that the page comes then: it would weaken the sign-in for a rare case.
- **Sending it by itself, or measuring anything:** never.
