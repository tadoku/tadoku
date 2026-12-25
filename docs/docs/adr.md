---
description: What architectural decision records are and the template for writing a new one.
sidebar_position: 2
title: Architectural Decision Records
---

# Architectural Decision Records

Read this when you want the reasoning behind a past design choice or need to record a new one.

## What are these?

ADRs record why a design was chosen. Keep them short; the sidebar lists them.
See https://github.com/joelparkerhenderson/architecture-decision-record.

## Template

Add `NNN-title.md` to `docs/docs/adr/`, with the next free number.

```markdown
---
description: One sentence on what was decided.
sidebar_position: N
title: "NNN - Title"
---

# [NNN] Title

- Status: [proposed | rejected | accepted | deprecated | ... | superseded by ADR-NNN]
- Author: @githubhandle
- Date: YYYY-MM-DD

## Context

## Considered options

## Decision

## Outcome
```
