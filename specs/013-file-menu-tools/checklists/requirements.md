# Specification Quality Checklist: File menu: tools and OS actions

**Purpose**: Validate specification completeness and quality before proceeding to planning
**Created**: 2026-11-25
**Feature**: [spec.md](../spec.md)

## Content Quality

- [x] No implementation details (languages, frameworks, APIs)
- [x] Focused on user value and business needs
- [ ] Written for non-technical stakeholders
- [x] All mandatory sections completed

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable
- [ ] Success criteria are technology-agnostic (no implementation details)
- [x] All acceptance scenarios are defined
- [x] Edge cases are identified
- [x] Scope is clearly bounded
- [x] Dependencies and assumptions identified

## Feature Readiness

- [x] All functional requirements have clear acceptance criteria
- [x] User scenarios cover primary flows
- [x] Feature meets measurable outcomes defined in Success Criteria
- [x] No implementation details leak into specification

## Notes

- Items marked incomplete require spec updates before `/speckit-clarify` or `/speckit-plan`.
- The spec has no [NEEDS CLARIFICATION] marker. The section "Defaults chosen (not yet seen by the user)" lists each gap that a default closes, and the main-session decisions M1 to M8.
- The spec names no source file, no service operation, no Win32 function, and no Git argument array. Git concepts (index, HEAD, parent, smudge filter) and Git configuration keys (`diff.guitool`, `diff.tool`, `core.fsmonitor`) define the behavior, so they stay. "The Windows edit action" is the user's own wording for the edit verb.
- "Written for non-technical stakeholders" is not met on purpose. The readers are developers. The spec names the index, filters, and WSL mode bits, because these facts are the requirement.
- "Technology-agnostic success criteria" is not met on purpose. SC-001 uses a stub diff tool, SC-006 uses Git's own working-form output as the oracle, and SC-010 and SC-011 name the packaged build and WSL. Constitution IV and VI require these oracles and this evidence.
- SC-010 uses the time and memory budgets B1 to B8 of plan.md "Budgets". The user approved them as proposed on 2026-11-26 (tasks.md T065).
- Probes P1 to P5, P8 to P10, and P11 have green tracked tests on Windows and in Ubuntu-26.04 (2026-11-27, research.md R8; T004 to T008, T010 to T013, T079). They support FR-011 (rename pairing in "Parent → working file"), FR-016 (`diff.<x>.command`), FR-025 (edit verb of unsafe types), and FR-032 (the final-path forms). Open: P6 for FR-030 (unverified; no safe probe exists, T009), P7 real keyboard input (T066 CDP record only, T068), U1 (T071), and U2 (T067). The FR-032 rewrite of 2026-11-27 names no Win32 function: it states the rule as final paths of open folders in two forms, so the "no implementation details" item still holds.
- The user answers of 2026-11-25 (trust action `open`, Save as `in-repository`, close prompt buttons) are in spec Clarifications.
- Validation pass of 2026-11-25: each user story has an independent test and Given/When/Then scenarios. The task's required cases map as follows:
  - F3 and the two working variants: User Story 1, scenarios 1 to 3.
  - No tool set: User Story 1, scenario 4; FR-006.
  - Trust prompt for repository-set tools: User Story 1, scenario 5; FR-016.
  - Commit view F3: User Story 1, scenario 12; FR-014.
  - Open, Open with…, Edit for the working file: User Story 2, scenarios 1 to 6.
  - Open this version and Open with… for the revision: User Story 2, scenarios 7 to 10.
  - Save as, one file and several files: User Story 3.
  - Rename / move: User Story 4.
  - Stop tracking: User Story 5.
  - Copy path(s), Show in Explorer, Blame, Find file…, Sort and group by: User Story 6.
  - WSL repositories: User Story 7.
