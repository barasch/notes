# Writer

Writer is a static page at `https://barasch.github.io/notes/writer.html`. It creates
Tufte-style Notes and screenplay-style Scripts. Existing handwritten HTML notes remain
outside Writer. The site homepage links to Writer.

## One-time setup

1. Merge or publish the Writer files to `notes/main`, then open the Writer URL.
2. Create a GitHub **fine-grained personal access token** owned by `barasch`.
   Select **Only select repositories → notes, writer-private** and give it
   **Contents: Read and write**. A shorter expiration is safer; replace the token
   in Writer when it expires. No other repository permission is needed.
3. Paste the token into Setup. Generate and keep the suggested random passphrase
   somewhere safe, then select **Set up Writer**. This writes only an encrypted
   token record, `editor-auth.json`, to the public `notes` repository. Note and
   Script source drafts are saved only in the private `writer-private` repository.
   The token and passphrase are never written in plaintext to either repository or
   browser storage. No server or other authenticated service is involved beyond
   GitHub.

Anyone can download the encrypted token record and try guesses offline. The generated
random passphrase protects against this; a reused or guessable password does not.

Setup happens once. Other devices use the same passphrase to unlock the shared
encrypted token record; their *unsaved* work does not sync. Every new tab and reload
asks for the passphrase. **Lock** saves local changes and reloads Writer, clearing the
decrypted token from the tab. If a local save fails, Lock asks before discarding the
tab's only copy of unsaved writing. The token can be rotated from the menu while
unlocked, even after the previous token expires, using a new authorized token. Losing
the passphrase means the encrypted credential and locally recovered drafts cannot be
decrypted; replace `editor-auth.json` manually and set up again.

## Notes

The Note editor places prose in the same narrow column and type as the public notes,
with live references in the margin. The style selector and circular menu remain fixed
at the lower right while the page scrolls. The site header remains fixed at the top;
when the large title scrolls out of view, its title and current section or subsection appear compactly in that header.

Use **Style** for body text or headings. **Format** adds bold, italic, underline,
small caps, superscript, subscript, Verse and Parallel verse. **Clear formatting**,
immediately below Format, removes inline typography without changing paragraph styles,
links, note references or verse structure. Verse is composed
directly on the page. Return adds an authored line; wrapping is not counted.
Blank lines are stanza breaks. In parallel verse, Tab from the original enters
the translation; Tab from the translation starts or moves to the next aligned
passage. Each passage can contain multiple independent lines in either column,
so line-by-line and stanza alignment use the same structure. Shift-Tab moves
backwards. Command/Control-Return or **Resume prose** leaves verse. **Verse options**
sets the starting number and whether every line or every fifth line is labeled.
On narrow screens the paired passages stack. Notes and inline formatting work
in either column, and the published article preserves the verse structure.
The menu adds sidenotes, margin notes, links,
images, pull quotes, and native tables. Sidenotes display automatically updated
numbers beside their editable text; margin notes remain unnumbered. To remove an
existing link without removing its text, place the caret in the link, open the
link dialog, and choose **Remove**. For a table, paste tab-separated rows from a
spreadsheet or another source. The first row becomes column headings, numeric cells
align right, and Writer supports up to 20 columns and 1,000 data rows. Images may be
uploaded to the repository or displayed from an external HTTPS address. Their captions
are edited directly below or beside the image and support links and inline emphasis.
Side captions move below the image on narrow screens. An external image remains
dependent on its host; publishing does not copy it into the repository.

### Equations and visualizations

Type or paste LaTeX delimited by `\(...\)` for inline math or `\[...\]` for a
display equation. Closing the delimiter converts valid source into a typeset
equation; malformed source stays available for correction. **Insert → Equation**
opens a LaTeX field with inline/display placement and a live preview. Click an
existing equation (or focus it and press Enter) to edit or remove it. This also
works in sidenotes, captions and verse. A draft stores the original LaTeX, and
the public article contains native MathML rendered by a locally bundled,
version-pinned KaTeX (MIT license in `vendor/`); no math script is needed by
the public article.

**Insert → Embed** accepts the existing X/HTTPS iframe embeds or a self-contained
HTML visualization. Choose **HTML visualization**, paste a complete HTML document
or fragment containing HTML, CSS, JavaScript and/or SVG, optionally add a
caption and select Full width, and use **Preview** before inserting. Click
**Edit** above a visualization to revise the original source or remove it.
The running visualization sits in an opaque-origin sandbox, never in Writer's
DOM or on a directly addressable executable page. The isolated player blocks
external resources and network requests, and does not receive credentials,
draft data or access to the containing note. Bundle any required library or
data into the source; Python/R programs, remote libraries, arbitrary fetches,
and visualizations relying on ChatGPT-hosted services are not supported directly.
A portable visualization can instead be generated or converted to standalone
HTML. Each source is limited to 500 KB.

HTML visualizations resize to their contents (80–2,200 px; taller contents
can scroll) and follow the selected appearance. Use CSS variables `--paper`,
`--ink`, `--muted`, `--rule`, and `--accent`, or `data-theme` on the HTML root
to make a visualization theme-aware. The same sandboxed player is used when
publishing. Equation and HTML visualization drafts use format version 3;
previous drafts require no migration.

Command on macOS, or Control on Windows and Linux, combines with B, I, and U for bold,
italic, and underline; K inserts or edits a link; and S saves the GitHub draft. Native
Command/Control-Z, Command/Control-Shift-Z, and Control-Y provide undo and redo. There
is deliberately no keyboard shortcut for Publish.

## Scripts

Choose **New → Script** to open the screenplay editor. Its elements are Act, Scene,
Action, Character, Parenthetical, Dialogue, and Transition. Tab advances through
Scene → Action → Character → Parenthetical → Dialogue; Shift-Tab moves
backwards. Shift-Tab from Scene selects Act, and Tab from Act returns to Scene. Act and
Transition can also be chosen directly without entering the normal cycle.

Return follows the drafting flow: Act → Scene, Scene → Action, Action → Action,
Character → Dialogue, Parenthetical → Dialogue, Dialogue → Action, and
Transition → Scene. Shift-Return inserts a line break inside the current element.
Character cues autocomplete names already present in the script and the authored
extensions `(V.O.)`, `(O.S.)`, `(O.C.)`, and `(OFF)`.

`(CONT'D)` is generated display text, never source text. Writer adds it when the same
character resumes after intervening Action or when dialogue continues across a page,
and removes it as soon as edits remove that condition. A page split also generates
`(MORE)` at the foot of the earlier page. The current pagination model and PDF export
share the same US Letter, 12-point Courier layout.

Select a second adjacent dialogue run and choose **Dual dialogue** to display the two
runs simultaneously; **Separate dialogue** reverses it. Scripts open in Page view; the
menu can switch to a continuous Pageless view or Single Page view, show or hide the linked Scene list,
enter Focus mode, and export Fountain or PDF. Single Page fits the same screenplay sheet
to the viewport; press Page Up/Page Down or tap the side margins to turn pages.
The Scene list stays within the viewport while scrolling. Fountain export uses `^` for the second
half of dual dialogue.
There is intentionally no title page, Script publishing, RTF export, or Note export.

## Saving and privacy

Focus enters full screen, hides the header and document title area, and leaves only the
menu icon visible; hovering or focusing the control reveals the style selector. Choose
**Exit focus** in the menu or press Escape to return to the full interface. Local
recovery is encrypted in this browser's site storage around 1.5 seconds
after a pause, or at least every twenty seconds during continuous typing. The circle's
border is green once recovered, yellow while changes are pending, and red with a
warning if recovery fails or is overdue. Local recovery includes images, but it is
specific to this browser and device. Clearing site data removes unsaved local copies.
Keep only one editing tab for a particular document at a time.

**Save** commits JSON source to `writer-private/main`: Notes go under `drafts/notes/`
and Scripts go under `drafts/scripts/`. The initial filename is derived from the title.
If that filename is occupied, Writer appends `-2`, `-3`, and so on. Saving again under
the same title updates the current draft. Changing the title and saving creates a new,
independently identified draft under the title-derived filename while leaving the
preceding draft unchanged. Duplicate displayed titles are allowed and receive numbered
filenames. **Save as** creates an independent copy without changing its displayed title
or the source draft.

The Drafts page shows each form, filename, creation time, and last-saved time, and can rename a file without changing its title or identity, or
permanently delete a draft after confirmation. Deletion removes both the GitHub source
draft and its local recovery copy but does not remove an already published Note page.
The time above the title shows the last explicit GitHub draft save. Autosaves never
touch GitHub or advance that time.

For Notes only, **Publish** first saves the private editable source draft, then makes
one fast-forward commit to `notes/main` containing the article, image files, and index
entry. The verified private source moves atomically from `drafts/notes/` to
`published/notes/`. The dashboard's Published tab shows the archived source;
View opens its public page, and Unpublish removes the public article and index
entry and restores the editable archive. It retains its public address and
original publication date even when the private filename is changed. A restored
edition retains its identity when its title is changed; Save as still creates
an independent copy. An interrupted archive or restoration can be finished
from Published. Git history and uploaded image assets are retained.
Scripts cannot be published. If another device changed a draft, Writer refuses
to overwrite it and keeps the local copy for comparison.

Run `npm ci && npm test` to exercise local recovery, credential encryption, Note and
Script editing, deterministic pagination, exports, draft conflict detection, and Note
publication.

### Permanent print editions (Notes)

Publishing a Note now also requests a permanent, typeset Landscape US Letter
PDF. The printer icon on its public header opens the PDF for printing or
download; it is dimmed while the PDF is being prepared. This is asynchronous:
the HTML and archived source are saved by Writer first, then the **Print
editions** GitHub Actions workflow composes the PDF from the public article
(no private drafts or Writer token are used). The workflow commits the
edition-specific PDF to `print-editions/<public-slug>/<publication-id>.pdf`
and requests a GitHub Pages rebuild. This can take a few minutes. Unpublishing
removes the matching PDF, if built, along with the article and index entry.
A stale in-flight build cannot attach a PDF to a removed or replaced edition.
Existing PDFs are never regenerated on unrelated site deployments.

The layout uses ET Book, independent main-text and numbered annotation tracks,
running headers and page numbers, measured paragraph breaks, stanza/line
breaks for verse, repeated table headers, and fitted figures. Exceptionally
long annotations continue on following pages under the same number. Full-width
objects reserve both tracks. A failed or unplaceable edition is reported in
the Actions run, rather than publishing an incomplete PDF.

Self-contained HTML visualizations are captured in the initial light-theme
state at print width. External videos/iframes and external images are printed
as descriptive URLs (the renderer does not fetch external hosts); X quotations
retain their text and link. A visualization that cannot be captured completely
also gets a link back to the article. Local uploaded images, text, native
equations and captions retain their printable form.

Maintenance: the workflow uses the repository's existing branch-source Pages
configuration, with `contents: write` and `pages: write` restricted to its
publication job. To retry a pending/failed build, run **Print editions** manually
from Actions. If the PDF is already committed, a manual run requests Pages
deployment again without changing it. Local integration test:
`npx playwright install chromium && node test/print-browser.mjs`.
