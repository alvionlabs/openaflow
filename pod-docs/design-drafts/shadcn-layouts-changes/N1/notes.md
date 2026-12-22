# N1: what looks different

Each item has a `<name>-before.png` and a `<name>-after.png`.

## Flow

- `narrow-flow`: when the main column is under 384 px, the flow folds to one line that names the current step. Before, it folded only in a window of 480 px or less, so a wide sidebar left a strip that cut off most of the steps.
- `flow`: a step with three lines of detail is 98 px high, was 100 px. The detail uses the stock 12 px text size, with its 16 px line. The column headings' letters sit slightly closer, as in the card's label.

## Next step card

- `narrow-card`: when the main column is under 384 px, the card has less padding and its button takes the full width. Before, this started in a window of 480 px or less.
- `card`: the title's line is 25 px high, was 26 px. The muted lines are 21 px high, were 21.7 px. Both use stock line heights.

## New session form

- `narrow-form`: when the main column is under 384 px, New session takes the full width. The reason is the same as for the card.
- `wrapper-error`: the box is 141 px high, was 145 px, because its lines use stock line heights.

## Add repo

No visible change. The dialogs match the pictures from before.
