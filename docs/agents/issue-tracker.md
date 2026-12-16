# Issue tracker

Keep issues and specs in `.scratch/`, one directory per feature.
Store the spec at `.scratch/<feature>/spec.md` and each implementation
ticket at `.scratch/<feature>/issues/<NN>-<slug>.md`. Start numbering at `01`.

Record triage state in a `Status:` line near the top of each issue.
Use the values in `triage-labels.md`. Append discussion under `## Comments`.

When asked to publish a spec or ticket, create its file at the corresponding
path. When asked to fetch a ticket, read the referenced file.

## Wayfinding

Store the map at `.scratch/<effort>/map.md` and child tickets under
`.scratch/<effort>/issues/`. Each child records its question in the body
and its `Type:` as `research`, `prototype`, `grilling`, or `task`.
Use `Blocked by: NN, NN` to list dependencies.

Choose the lowest-numbered open, unclaimed ticket whose dependencies
are resolved. Set `Status: claimed` before work starts. When resolved,
add `## Answer`, set `Status: resolved`, and add a short summary and link
to the map's Decisions-so-far section.
