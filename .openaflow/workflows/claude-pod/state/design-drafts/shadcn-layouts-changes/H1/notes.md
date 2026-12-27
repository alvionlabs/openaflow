# H1: run header, urgent banner, quit overlay, and Auto-continue

Widths below are the width of the `<main>` content box, not of the window. At 1280 px, the header and the banner look as before.

- **Banner with a count** (`banner-with-count-*.png`, 660 px): it stacks below 672 px, was 620 px. The width follows the stock `@2xl` size. It also hides the repo name below 768 px, was 760 px.
- **Banner with no count** (`banner-no-count-*.png`, 560 px): it stacks below 576 px, was 520 px. The width follows the stock `@xl` size.
- **Header, medium-narrow** (`header-460-*.png`, 428 px): the long link label and the 24 px title now show from 384 px. Before, the short label showed up to a 480 px window.
- **Header, narrow** (`header-390-*.png`, 358 px): the title is 20 px, was 22 px. Tailwind has no 22 px size.

No picture for these:

- The status word's line height is 1.25, was 1.2 (the shared `Status` part). The difference is 1 px.
- The gap between the label and the arrow on **Open run** and **Open the wave board** is 6.3 px of clear space, from the text to the drawn arrow. It was 6.3 px before, so nothing changed.
