// The German word of each English label that has more than one in the app: „Site“ is „Werk“ over the filter of the landscape
// and „Standort“ on an element's page, so a guide can use a word that exists and still name a field nobody finds
// (#761: eleven of them stood in the guides). scripts/docs-labels.test.mjs compares every German reader guide with its
// English twin and asks here only for these labels.
//
//   Label: "word"                          this German word in every guide
//   Label: ["word", { other: { page: n }}] the other word stands on that page, n times
//
// The test fails for a word that is not here? Look at the place in the app, not at the other language: take the
// word that stands there, and enter it when it is a second right one.

export const GERMAN_WORDS = {
  Approved: ["Abgestimmt", { Freigegeben: { "use/faq": 1, "use/read-the-architecture": 1 } }],
  Caveats: "Hinweise",
  Change: ["Änderung", { Ändern: { "use/keep-your-department-current": 1 } }],
  "Change proposal": "Vorschlag ändern",
  "Choose files": [
    "Dateien auswählen",
    { "Dateien wählen": { "use/keep-your-department-current": 1 } },
  ],
  Comment: ["Kommentieren", { Kommentar: { "use/read-the-architecture": 1 } }],
  "Computed from": "Berechnet aus",
  "Create proposal": ["Vorschlag anlegen", { "Vorschlag erstellen": { "use/process-map": 1 } }],
  Department: "Abteilung",
  Details: ["Angaben", { Details: { "getting-started/tour": 1 } }],
  Dismiss: "Verwerfen",
  Done: "Erledigt",
  English: "Englisch",
  Expert: "Expert",
  Findings: ["Befunde", { Auffälligkeiten: { "use/read-the-architecture": 1 } }],
  Focus: "Schwerpunkt",
  Header: "Kopf",
  Import: "Übernehmen",
  "In review": [
    "In Abstimmung",
    { "in Prüfung": { "getting-started/tour": 1, "use/interview": 1, "use/review-and-decide": 2 } },
  ],
  Info: ["Hinweise", { Hinweis: { "use/read-the-architecture": 1 } }],
  Link: "Verknüpfung",
  Merge: ["Übernehmen", { Übernahme: { "use/review-and-decide": 3 } }],
  Mine: "Meine",
  "No process": ["Ohne Prozess", { "Kein Prozess": { "use/keep-your-department-current": 2 } }],
  Off: "Aus",
  Open: ["Öffnen", { Offene: { "use/read-the-architecture": 1 } }],
  Origin: ["Herkunft", { Ursprung: { "use/read-the-architecture": 1 } }],
  Owner: "Verantwortlich",
  Read: "Lesen",
  Ready: "Fertig",
  Reason: "Grund",
  References: ["Verweis auf", { Verweise: { "use/review-and-decide": 1 } }],
  Reply: ["Antworten", { Antwort: { "use/interview": 2 } }],
  Reports: "Berichte",
  "Short description": "Kurzbeschreibung",
  "Show changes": ["Änderungen zeigen", { "Änderungen anzeigen": { "use/review-and-decide": 1 } }],
  Site: "Werk",
  Snapshot: ["Snapshot", { Stichtag: { "use/read-the-architecture": 1 } }],
  Source: ["Quelle", { Herkunft: { "use/kpis": 1 } }],
  State: "Status",
  System: "System",
  Time: "Zeit",
  To: "Nach",
  Type: ["Art", { Typ: { "use/read-the-architecture": 1 } }],
  "Unsaved changes": "Nicht gespeicherte Änderungen",
  Upload: ["Hochladen", { Upload: { "use/review-and-decide": 2, "use/scenarios": 1 } }],
  Usage: "Nutzung",
  Versions: ["Fassungen", { Versionen: { "getting-started/rollout": 1 } }],
  View: ["Ansehen", { Darstellung: { "use/read-the-architecture": 1 } }],
  "Where the number comes from": "Herkunft der Zahl",
  "not set": "nicht angegeben",
};
