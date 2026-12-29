# When something does not work

<p class="lead">For people using the app, not a server-repair recipe: what to check when you have no access, an action is missing or refused, an interview or a session gets in the way or a landscape stays empty, and what to give IT.</p>

For background, see [Common questions](faq.md).

::: tip The help opens beside your work
**Help** in the account menu opens the installed guides in a new tab, so your work in the app stays
where it is. In the help's navigation, this page is under *Use*.
:::

## I can sign in, but I have no company access

A person without a role lands on **My Interviews**. Without invitations or history of their own, the
page explains that the account has no role yet; a link into the workspace shows **No access**. Ask IT
to check the role mapping or the direct role. An interview invitation alone gives only access to
that interview and its proposal. IT's [sign-in guide](../operate/sign-in.md#check-the-first-sign-in)
explains the checks.

If the local login says that the browser did not keep the session, use the company's correct HTTPS
address. Do not work around it by weakening the browser's cookie settings. IT checks the public URL
and the proxy configuration in the [installation guide](../operate/reverse-proxy.md).

## I cannot see a form or a save action

Check the ref and the view mode:

- A snapshot or a read-only demo cannot be edited.
- **Management** mode hides the editing entries; **Key user** or **Expert** mode shows only the
  actions your role permits.
- A key user proposes for their own departments, not for the catalog or other areas.

See [the key user guide](keep-your-department-current.md) and
[the plan and earlier states](read-the-architecture.md#look-at-the-plan-or-an-earlier-state).

## A page or an entry in the menu is missing

A guide names a page, a button or a form that you do not have? Your company may have switched that area off: value streams, KPIs
and reports, capabilities, comments on processes, or knowledge about systems. An old link to such a page says so. Nothing is deleted.
An admin can switch the area on again ([Features on or off](../operate/customization.md#features-on-or-off)).

## A proposal, save or import was refused

Keep the message, and the diagnostic code if one is shown: typed into the search (<kbd>Ctrl K</kbd>), it leads to what it means and how
to fix it. Then check what changed:

| What the refusal says | What to do |
|---|---|
| A reference is missing or ambiguous | Correct the named item. A similarly spelled name is not necessarily the same element. |
| The target changed | Read the explanation of the update and check the new preview before you submit again. Keep your unsaved text while you follow that flow. |
| A department or role restriction | Ask the responsible key user or Expert. Changing the view mode does not change rights. |
| The import file changed | Check it again: the preview of one file does not authorize another. A new install can start with the systems sheet, which may name departments and sites; check its preview rather than first creating a CLI workspace you do not need. |

See [the proposal path](keep-your-department-current.md#how-a-change-becomes-a-proposal),
[review](review-and-decide.md), [the editor's save flow](../model/expert-tools.md#save-or-save-as-a-proposal)
and [the import](../model/import.md).

## A Word file or a picture was refused

The message says why. These are the usual reasons:

| What it says | What to do |
|---|---|
| A file of an old Word version (`.doc`) | Open it in Word and save it as `.docx`. For a whole folder there is [a script](work-instructions.md#convert-a-folder-of-doc-files). |
| Protected with a password, or contains macros | Remove the password, or save it as a Word document without macros. |
| No text that can be read | The text stands in text boxes. Move it into the page itself. |
| The file or the picture is too large | Make the pictures smaller or crop them. If the message names a limit in MB, your admin can raise it. |
| The store for pictures is full | Only an admin can help: [pictures and their limits](../operate/documents.md#pictures-and-their-limits). |

## I find nothing under **Knowledge**, or a file is not read

- Without the knowledge container the search goes by words only, and a German question finds hardly any
  English page: search with a word in the language of the source.
- Tables and columns show in **Expert** mode only. The search does not find a page that is only a picture.
- New files and wikis come in only while the knowledge container is connected. An admin sees that under
  **Administration**, **Knowledge container** ([When it does not work](../operate/knowledge-container.md#when-it-does-not-work)).

## I cannot find **Approve**

**Approve** stands only on a proposal that changes nothing but documents of your own department, and only while there is no conflict. If it
is missing, a line under the title says why: somebody else decides, there is a conflict, or you have to switch to **Key user** mode at the top. You also need the role key user for that department: ask your admin
([Approve an instruction](keep-your-department-current.md#approve-an-instruction)).

## The interview is unavailable or another tab owns it

- IT must enable the assistant before a new interview can begin.
- The department must exist. An Expert or an admin invites a known account, or the email address
  of the person's company sign-in: that invitation waits under **Awaiting first sign-in** until
  the person signs in with that address for the first time.
- Read the current data notice before starting.
- When another tab owns an interview, use the choices shown to read along or to take it over; do
  not send the same answer repeatedly in both tabs.
- A sent interview stays sent: a Rückfrage is answered in its proposal's conversation.

See [the interview guide](interview.md).

## A session ended while I was editing

Sign in again through the page's sign-in flow. Do not clear the browser's storage as a first remedy.
The editor can keep a local draft for the same person; signing out explicitly removes that person's
drafts after the confirmation it asks for. See
[drafts and read-only refs](../model/expert-tools.md#drafts-and-read-only-refs).

::: warning If a save failed
If the page reports a failed write, keep the text and the message for IT.
:::

## A landscape is empty or its drawing failed

Check the ref, the filters and the collapsed groups. A scenario, a snapshot or a demo ref may
contain a different model. Reset only the filters you mean to remove. When a layout fails, use the
filter, collapse or retry controls on offer; they do not change the model. If the same case still
fails, give IT the ref, the view mode and the active filters, with the error text. See
[the company landscape](read-the-architecture.md#start-with-the-company-landscape).

## Help opens an English page or a reference is unavailable

The guides and the diagnostics are German and English; the other reference pages are English only. The German help shows such a
page in its own German frame and says that the text is English, and the language switch
leads to the other version of a guide.

The installed guides and their pictures need no internet. An external reference can still need it,
and so does a link to a project-internal record or to a file outside the guides: it opens that file
in the public repository on GitHub.

## What should I give IT?

Describe the action, the ref and the view mode, the visible message or code and whether it happens
again. **About C4visual** in the account menu shows the build's version and commit; include them
when you ask IT for help.

::: warning What stays out
Share screenshots or model content only through your company's approved channel. Never include
passwords, API tokens, browser cookies or private interview answers.
:::

## Where next

- [Common questions](faq.md): rights, proposals, AI, imports and exports.
- [Keep your department current](keep-your-department-current.md): how a change becomes a proposal.
- [The department interview](interview.md): from the invitation to the proposal.
