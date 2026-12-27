# V1: viewer

- **800 px window** (`width-800-*.png`): the list of files is beside the frame. Before, the dropdown was above it. The two forms now switch at 768 px of the page's width (the stock `@3xl` size), not at 820 px, so the minimum window always shows the desktop layout.
- **Long run name** (`long-name-*.png`, 800 px): the name is cut with "…", and **Open in browser** stays in the window. Before, the back link did not get narrower, so it pushed the button out of the window and the page scrolled sideways.

No picture for these:

- While the Reload banner shows, the run's name in the top bar sits up to 1 px lower.
- A window that you make wider changes to the list at 768 px plus the width of the page's scroll bar, if the page has one. The app's window can't be that narrow.

Everything else looks the same at 1280 px and at 700 px, in Light and Dark.
