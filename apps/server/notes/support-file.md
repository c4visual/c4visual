# The support file (ADR-0056, #990)

`support/`, the route `makeSupportFile` (`routes/support-file.ts`) and the command `support.mjs` (`cli/support.ts`).

- **`shown.ts` is the gate.** The file is written from `Shown` alone, and only that class makes one: from a word of `SUPPORT_WORDS`, a number, a time, or a text it compares with a closed list. It gives back the
  text of the list, never the one it was asked about. A new fact needs its words there; a new kind of value needs a method that takes a number or a list, never a pattern that a name could fit.
- **`messages.ts`** has the fixed messages of the server's warnings and errors. `support-messages.test.ts` reads the source and names what is missing. A message with a value in it stays out: put the value into
  the object, as the log wants it anyway. **`codes.ts`** has the codes and classes. A code that is missing there appears as "not listed", which costs whoever helps a question and nobody a secret.
- **`log.ts`** (`SupportLog`): `heard` gets every line pino writes (`hooks.streamWrite` in `app.ts`) and looks at one character of those that are no warning. It never throws and never logs. It works while a line is written, so every pattern and loop takes time in proportion to the line (`support-log-speed.test.ts`): `\s` takes the ends of lines, and `^` stands behind `\r` and U+2028, too. The same
  warnings and errors are one entry with a counter. At most 100: the oldest warning goes first, then the oldest error, and a new warning never costs an error its place.
- **Routes:** `app.ts` adds `route`, the pattern, to the lines of its error handler. Their messages come from `error-answer.ts`, where `SupportMessage` is the type of the text, as wherever a log call takes one from
  elsewhere: what is not listed does not compile. An undeclared error code names a route in its text, so it is "not listed", with the code and the route beside it. `ONLY_THE_DAY` names the routes of ADR-0052: their time is rounded to the day when the line is read, so the order says nothing either. The same error beside it can still narrow the time down; the owner decided to keep the day all the same (#1038).
- **`checks.ts`** is what the server and the command both ask. It changes nothing and makes no repository. Each part has `SUPPORT_WAIT_MS`, the database five times as long in the command; one that hangs or fails says so in its own row (`Parts.rowsOf`). While its last question still runs it is not asked again.
- **The command** has no parts and no start time. With `--log` it reads the container's log: whatever stands before the first `{` of a line is passed over, a line that is none of ours is only counted.
- **No audit entry,** or an older version would not start on the database any more. The log says `support file put together` with the user id.

A problem of the settings (`ConfigError`) begins with the name of one variable and a colon, or the file cannot name it (`config.test.ts`).

Tests: `support-file.test.ts` (foreign values in every field, the limits, the types), `support-file-routes.test.ts` (who gets it), `support-messages.test.ts`, `bundle.test.ts` (the command).
