# UI score, first slice (T5.9)

Scored with the `ui-score` rubric (seven categories, 100 points) by reading the code and checking
360 px screenshots (`shots/slice1-*.png`, made by `tests/e2e/payments.spec.ts`).
Screens: Dues (S08), Payments list (S09), Payment detail (S12), Record (S10), Collection sheet (S11),
Notifications (S24).

## Before

| Category | Score | Evidence |
| --- | --- | --- |
| Color discipline | 14/18 | A normal state shown in a status colour: "Verified" (list, detail) and "Paid" (dues) were green on every row (-4). |
| Hierarchy & typography | 17/18 | Sizes come from the token table, number and label differ clearly; list amounts use the lead size, not the money size (-1). |
| Layout & rhythm | 8/14 | 16 px gutter (`px-4`) and `space-y-4` instead of the rubric's `px-6`/`space-y-6` (-6). Kept on purpose, see below. |
| Cards & elevation | 3/12 | Lists and key-value blocks had a 1 px border and the page's own colour: no tone separation (-5), borders doing the separating (-4). |
| States & a11y | 18/18 | Loading (`app/(app)/loading.tsx`), error (`app/error.tsx`), empty states on every list; 44 px targets; icon-only buttons have labels; status always has text and an icon. |
| Motion & interaction | 8/8 | Only the sheet slide; `prefers-reduced-motion` is handled in `globals.css`. |
| Coherence | 11/12 | One radius scale, one accent, one icon family; controls 48 px. Stat tiles and chips are white while lists are grey (-1). |
| **Total** | **79/100** | C+ |

## Fixed

- "Verified" and "Paid" are now the neutral tone with a check icon. Colour is kept for what needs
  attention: Awaiting (blue), Part paid (amber), Overdue, Rejected and Disputed (red).
- List and key-value containers on the slice screens now use the surface tone (`bg-surface`), so the
  card reads against the white page without a shadow.

## After

| Category | Score |
| --- | --- |
| Color discipline | 18/18 |
| Hierarchy & typography | 17/18 |
| Layout & rhythm | 8/14 |
| Cards & elevation | 8/12 |
| States & a11y | 18/18 |
| Motion & interaction | 8/8 |
| Coherence | 11/12 |
| **Total** | **88/100** (B) |

## Not changed, on purpose

- **16 px gutter and `space-y-4`.** PLAN section 8 designs the 360 px phone first with equal 16 px
  edges; 24 px gutters would cost a fifth of the width. This is the whole 6-point loss in Layout.
- **1 px borders.** PLAN section 8 says "no decorative effects", so there are no shadows. The
  borders stay on inputs, chips and tiles; lists now also have the surface tone. This is the
  remaining 4-point loss in Cards.
- Screens outside the slice (Members, Settings, More) keep their old containers; they can take the
  same one-line change when they are next touched.
