# Editra Roadmap

## Document template prototype

The [invoice and report demo](../examples/document-templates.html) exercises one repeating table row,
read-only preview and separate HTML or DOCX files per record. This is an evaluation prototype.
Production suitability and customer demand remain unvalidated.

- One section per template. Nested repeats, conditional sections and batch printing are outside this prototype.
- Use ordinary table body rows. Merged cells spanning rows can prevent automatic table segmentation.
  A row and heading too tall for a printable page may be rejected when splitting is disabled.
- Browser print and PDF results depend on fonts, browser and print settings. Microsoft Word may repaginate DOCX.
- The host supplies formulas, taxes, grading, rank and other business decisions. It owns authorization,
  validation, approvals, storage and delivery. Review the [security limits](./API_REFERENCE.md#repeated-row-templates)
  before evaluating real workflows.

## Planned

- Standards-based Clipboard API enhancements.
- Optional CRDT transport adapters and presence servers.
- DOCX package import/export with higher native Word fidelity.
- Accessible screen-reader announcements for complex table operations.
- Pagination-aware widow/orphan controls.
- Footnotes, endnotes, citations, and bibliography management.
- Automated cross-browser visual regression coverage.
- Language packs and right-to-left layout tools.

## Under consideration

- Offline-first document storage.
- Pluggable spell-check providers.
- Template marketplace and reusable content blocks.
- Mobile-optimized contextual toolbar.

Roadmap items are proposals, not commitments. Approved work must be documented in the user guide and release notes when released.
