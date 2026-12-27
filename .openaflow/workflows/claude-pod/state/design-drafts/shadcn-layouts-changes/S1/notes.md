# S1: window layout, sidebar, and run cards

Dark theme, fixture repos.

| Change | Before | After | Why |
|--------|--------|-------|-----|
| At 800 px, the sidebar is beside the main column, with its resize handle. It goes on top only below a 768 px page (was 820 px). | `width-800-before.png` | `width-800-after.png` | The app's minimum window is 800 px wide, so it always shows the desktop layout. |
| The name on a run card has 20 px lines (was 21.7 px), so each card is 2 to 5 px shorter, and the repo line is a little tighter. | `sidebar-before.png` | `sidebar-after.png` | Tailwind's stock 14 px text has 20 px lines. |
| The `OpenAFlow` title is 16 px (was 15 px), with tighter letters: 3 px wider. | `sidebar-before.png` | `sidebar-after.png` | 15 px is not a stock size. |

Too small for a picture: on the wave board, **Back to the run** has a 20 px line (was 21.7 px), so the board starts about 2 px higher. The letters of **No repos yet** are 0.1 px closer.
