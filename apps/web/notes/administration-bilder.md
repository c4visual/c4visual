# Administration: Bilder (ADR-0049 §6)

`/admin/pictures` (`features/admin/pictures-page.tsx`, `pictures.ts`, `remove-pictures-dialog.tsx`): three tiles
for how full the store is, then one of three lists, `?list=` and `?page=` in the address; without `list` the unused
ones, since only they ask for something. Thumbnails are the pictures themselves (`pictureUrl`), loaded lazily.

**„Dokumente“ or „Wissensquellen“** (`?purpose=knowledge`, #660) stands before the lists. The texts that say what a picture belongs to come from
`textsOf(purpose)`; the previews of knowledge sources from the admins' own address (`adminPictureUrl`), since `pictureUrl` answers for documents only.

- **„Endgültig löschen“** (any picture) and **„… ungenutzte Bilder löschen“** (the ones on the page) ask in one
  dialog, which names the files of today and what the page cannot see: older versions and backups. The server
  decides again what is unused; what stayed is named in the status line.
- A deleted picture has no preview. „Wieder erlauben“ lifts the refusal, „Hochladen sperren“ adds it to one
  that was only tidied up.
- The audit page names a picture by the first 12 digits of its hash (`short-hash.ts`), as the lists do.

**„Dokumente mit Bildern (.zip)“** stands in the export menu of „Architektur“ (`CatalogExportMenu`) for Experts and
admins when the version has a document with a text. A plain link: the browser streams the file.
