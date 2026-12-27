# Pictures of documents (ADR-0049 §6)

`pictures/` and `routes/pictures.ts`: the store of the pictures that documents name with
`![…](picture:<hash>)`, in the table `pictures`, never in git. `PictureService` is its one writer.

**What is stored** (`clean.ts`). A file is taken apart and written again from the parts a browser draws, without
decoding the drawing: no image library (the usual one, `sharp`, ships LGPL code, ADR-0014), no quality lost, and
the same picture always gives the same bytes, whatever its metadata were. The hash is that of the
cleaned bytes. Two things survive in a neutral form, because the picture would look wrong without them:

- the rotation of a JPEG or PNG, in an EXIF block that holds nothing else (browsers ignore it in a WebP, so there
  it goes);
- the colour space, as a new ICC profile written from the numbers of the old one (`colour-profile.ts`): phones
  write photos in Display P3, and without a profile they look dull. Greyscale profiles (Photoshop's dot gain) are
  kept the same way. A profile made of tables (CMYK, some printers) or with curves over 4096 points is dropped.

Ancillary PNG chunks are kept only at exactly the length their numbers have. What stands *inside* the compressed
drawing is not looked at: whoever hides bytes there on purpose can still do so; no camera does. A file may have
50,000 parts at most, or its memory would be a hundred times its size.

An animated PNG becomes its still picture; an animated WebP is refused. The pixels are compared with the
originals in a browser when `clean.ts` changes; the unit tests check the parts, truncated and damaged files.
**A change of what the cleaner writes changes the hash of a picture uploaded again**: the stored ones stay, but
`refused` no longer matches them.

**A removed picture keeps its row** without the content (`removed_at`), so the delivery answers 410
`picture_removed` and not 404. `refused` marks one removed for good: `add` refuses the same content until an admin
allows it. Tidying up (`mode: "unused"`) does not refuse: a later import may bring the same company logo.

**Uses are read from git each time** (`ModelService.pictureUses`: one `git grep` over the heads of
`listRefs` and of the archived scenarios, which can be restored; kept until a ref moves), never stored. Heads only: an older version of `main` may still name a
picture that counts as unused, and the page says so. Any `.md` file counts, wherever it names the
picture. Another kind of text that shows pictures gives the service one more `PictureUses`, and its own
`purpose` with a total of its own (`PICTURE_PURPOSES`).

**`uploaded_at` is the last upload** of the content, also when nothing new is stored: a draft in a browser may
name it since then, so the 30 days start again.

Every write takes one advisory lock, so uploads at the same time cannot pass the total together.

**Delivery** is a contract route for viewers (`private, no-cache` with an ETag, so a removed picture is gone at
once), with the logo's policy. Browsers ask on every use, so an answer without a body (`If-None-Match`) reads the picture's
state alone, never its content. **The archive** (`archive.ts`, `zip.ts`) streams: pictures first, then the
texts, whose links it rewrites, so a picture removed in between is named and not linked. No zip64: the
largest total (`DOCUMENT_PICTURES_MAX_MB_LIMIT`) fits into 4 GB, and more is refused before the first byte.
