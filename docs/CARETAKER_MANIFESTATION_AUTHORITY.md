# Caretaker manifestation authority

**Caretaker** and **manifestation** are product words. Do not use `curator`, a `latest`
manifestation, or a second command authority in code or UI. This page holds the rules a
caretaker feels.

Each gene's text lives in two plain tables in the main Iconoplasm D1, behind
`workers/iconoplasm/caretaker-texts.js`. `icono_gene_texts` holds the hash of the factory text and the Tags
the workstation writes (`PUT /api/iconoplasm/admin/genes/<SYMBOL>/text`), and which caretaker version the gene uses.
`icono_caretaker_text_versions` holds every look a caretaker kept (one working copy a day, sealed by the moments below). The factory's prose
lives on Bunny Storage under its hash (`texts/v1/<SYMBOL>/<sha256>.txt`,
`workers/lib/iconoplasm-factory-prose.js`, private to the Worker), written before its row; the row
keeps the hash, the length in characters (the caretaker admin shows it beside a version) and the
Tags (B-1156: the prose was 72 MiB of the 500 MB D1). The gene's text is the
chosen caretaker version unless it was withdrawn, and the factory text otherwise
(`readGeneText`); the workstation reads it back through `GET /api/iconoplasm/admin/texts`.

## Caretakers edit Tags; prose is the workstation's intermediate (B-1397)

- The caretaker panel shows and edits **Tags only**: the Tag chip editor, Tag history with
  added/removed chips, portraits and "Made from version N". There is no prose editor, no
  character count, no Auto buttons, no "Show on the gene page" switch and no prose diff.
- Prose remains the workstation's intermediate: the factory text's prose is written by the
  workstation and stored on Bunny exactly as before (`writeFactoryGeneText`, `readGeneText`,
  `withProse`), because every generation request validates and hands out the exact source
  prose (`workers/lib/iconoplasm-generation-provenance.js`). It is never shown on the site.
- A caretaker save (`POST .../saves`) carries Tags and fields only. It inherits the prose of
  its base version — the named `based_on_revision_id` ("Edit from here"), else the role's
  newest version, else the gene's current text (a caretaker version in D1 or the factory
  prose on Bunny) — and records that prose's `text_sha256`, so version rows stay valid
  generation sources. The dossier and save responses never return prose (`revisionView` has
  no `body`), and the retired prose-only `/revisions` route and `/page-visibility` route
  are gone.
- The public gene page has no Vignette section, and the stable gene object carries no
  `canonical_manifestation`. Tags are never published; the caretaker's editor reads them
  through an authenticated route. The daily digest has no lore section.
- The old on-site taggerizer (Workers AI "Auto-extract tags from prose" / "Auto-correct
  prose from tags") was removed with the editor buttons, its daily call counter table and
  the Worker's `[ai]` binding.

## The caretaker stewards the gene; the writer owns nothing

- No one owns a manifestation. The active caretaker of a gene may edit, withdraw, restore
  any line on it, whoever wrote it. History names each version's writer.
- A former caretaker has no say over text they left, and a stranger has none: both are refused
  and nothing changes. Leaving always keeps what was written.
- Any active Brinedew account signed in through Discord may claim an available gene (server
  membership is no gate); an account holds one active or suspended gene and a gene has one
  caretaker. An administrator may offer a gene instead, and the account accepts or declines.
  Tenure runs `pending_acceptance` -> `active` or `ended`, and `active` <-> `suspended` ->
  `ended`; `ended` is final, a later tenure gets a new ID, and suspension is read-only.
- An active caretaker's supervote on a candidate image of their gene weighs 10, up or down. A new
  gene-page comment queues a Discord DM to the active caretaker; a Discord failure never rolls
  the comment back, and nobody is told of their own comment.

## History keeps one version per look; a save with Tags becomes the gene's text

- The editor saves at every pause into one working copy per caretaker per gene, overwritten in
  place (B-1160). The copy is sealed, and the next save starts a new version, when portraits are
  ordered from it (an order, a receipt or an in-site job names it), on the first save of a new day
  in the caretaker's own time zone (the panel sends `utc_offset_minutes`), on "Edit from here"
  from another version (`based_on_revision_id`), and when another caretaker takes over (each role
  has its own line). The order check is
  inside the overwrite's own UPDATE, so an order that lands mid-save still wins and "Made from
  version N" always names the exact Tags. Caretakers curate chip by chip (144 of 160 follow-up
  saves on 2026-10-20 changed only Tags), so a version per pause was noise: CTCF had 31, three of
  which made portraits. Migration 0142 folded the old versions the same way.
- Versions of a line are numbered 1, 2, 3 and so on. Writing after a withdrawal starts a new line.
- History shows one row per version: when, who, how many tags it added and removed against the
  row below, and the portraits drawn from it. Selecting a row shows the tag changes as chips,
  every portrait (opened in the gene page's viewer) and "Edit from here", which loads that
  version's Tags into the editor and saves them as a new version based on it. The Original sits
  at the bottom.
- A save with Tags becomes the version new images are drawn from.
- Withdrawing a line hides all its versions. The gene falls back to the newest tagged version
  still standing, then to the factory text. Restoring brings back the versions withdrawn with the
  line's newest one and makes the line's newest tagged version the gene's text again. Withdrawal
  is not a purge and does not touch backups. An erasure request arrives by email and the operator
  runs the account erase command in `docs/ICONOPLASM_OPERATIONS.md`; erasure and an
  administrator's "end and withdraw" withdraw that tenure's lines in the same batch.
- The factory line cannot be withdrawn and is the last fallback.

## Retries save once; the actor comes from the session

- A command ID is an idempotency key: the version ID is derived from the account and the command
  ID, so a retried autosave returns the version it already saved instead of saving twice.
- Two saves racing on one line both read the next number; the database's unique (line, version)
  key lets one in and answers the other `409 TEXT_VERSION_CONFLICT`. The panel keeps the Tags and
  the retry saves them again, so the later save wins.
- A user command takes its actor from the authenticated session; an actor ID in a body is ignored.
  A cross-site or non-JSON mutation is refused before parsing, and a body is at most 96 KiB. Only
  the gene's active caretaker may write; a past caretaker and a stranger get `404`, and a
  suspended tenure gets `409 ASSIGNMENT_NOT_ACTIVE`.
- `account_id` and `gene_id` are permanent. Symbols are aliases that can be renamed or merged, and
  tenure and history follow the gene ID. An erased author shows as a stable anonymous name.

## Where the seed text came from

- Each gene's system seed was imported once, on 2026-08-31, from the primary D1's old
  `icono_gene_essence.manifestation` column. That column had been written through a 4,000-character
  cut since June, so about 6,900 seeds are the first 4,000 characters of a longer text (B-977).
- The full original texts are in the workstation's `D:\Coding\Datasets\iconoplasm\prompts.db`
  (`manifestations` table), where its description batches still write; each finished text goes to
  the Website through the route below.
- Factory text changes only through the workstation's `PUT /api/iconoplasm/admin/texts`; a
  caretaker's Tags change only through their own save (B-831, B-949).

## The size limit

Factory prose is at most 10,000 code points and 16 KiB, checked the same way in the browser and on the
Website (`workers/lib/iconoplasm-manifestation-prose.js`). 99.9% of the original texts fit
(measured on `prompts.db`, B-977). Caretaker saves carry Tags and fields only (at most 32 KiB).

## Images use exact sources, and releases are proven in a browser

A caretaker can go from a candidate image to the saved version that made it. Each candidate on
the gene page shows "Made from version N", which opens that version in History, including after
later edits. The link comes from the stored source of the image and appears only in the
caretaker's own dossier (`candidate_sources`), never in the public gene object. An image from
before sources were recorded shows no link, and nothing is guessed for it.

An image request captures its source at acceptance: the gene's text ID (`readGeneText`), its
SHA-256 and length, recipe and model (`workers/lib/iconoplasm-generation-provenance.js`). A later
save, departure or withdrawal does not alter it, and a source that can no longer be read fails
closed; no newest-row fallback exists. Deployment is not proof: fresh logged-in browser tests cover edit, rollback, a handover (hide and restore the
predecessor's text), leaving, an exact image source and a conflict retry, on two genes.
