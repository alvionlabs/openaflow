# D1: wave board and engineer view

Dark theme, fixture repo.

| Change | Before | After | Why |
|--------|--------|-------|-----|
| The engineer view's two columns stack when the main column is under 672 px wide, as in this 1,000 px window with the default sidebar. Before, they stacked only in a window of 820 px or less. | `engineer-1000-before.png` | `engineer-1000-after.png` | The switch follows the room that the view has, not the window. With the default sidebar, windows from about 820 to 1,040 px now stack. |
| Each filter is 1 to 4 px wider, because its word is 13 px (was 12.8 px). A card is 1 to 2 px higher. | `board-before.png` | `board-after.png` | The shared status part, and Tailwind's stock line heights. |
| In the engineer view, the details have 20 px lines (were about 21 px), and the timeline's rows have 20 px lines (were 19 px). A result's dot is 8 px (was 7 px). | `engineer-before.png` | `engineer-after.png` | Stock line heights, and the shared status part. |

At 1280 px and at 800 px, the engineer view keeps its form: two columns at 1280 px, also with a 400 px sidebar, and stacked at 800 px.

Too small for a picture: the small capital labels have slightly less letter spacing, and so has the engineer view's title. When the board scrolls sideways, its last column keeps 4 px more room at the end.
