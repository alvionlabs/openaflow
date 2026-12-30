# OpenAFlow design rules

Read this before any UI change. It holds all design rules.

## Names

Use these names in the UI, the docs, the code, and your replies. One word has one meaning. A name says what the part is, not how it looks.

| Name | What it is | Code |
|---|---|---|
| Runs list | The repos in the sidebar, with their runs under them | `RunsList` |
| Repo group | One repo in the sidebar: its repo row, then its runs | `RepoGroup` |
| Repo row | The fold chevron, the repo's name, its count of notes, the ⋯, and the + | `RepoGroup` |
| Repo menu | The ⋯ menu on a repo row | `RepoMenu` |
| Run page | The page of one run. Its flow is there from the first moment, with the Start card. Its Auto-continue switch comes with its plan | hash `#/<repoId>/<plan>`, or `#/<repoId>/run/<id>` while the run has no plan |
| Repo page | A repo's own page: the notes for the whole repo, and only a session that is in no run, or that got one while its terminal showed here | hash `#/<repoId>` |
| Sidebar run | One run in the sidebar: a status sign and the full name | `SidebarRun` |
| Temporary name | A run's name while it is still the first line of the user's text | `nameFrom: 'text'` |
| Status sign | A status as a shape: a run's in the sidebar, and the turning ring on a card that works | `StatusSign` |
| Sidebar handle | Resizes the sidebar | `SidebarHandle` |
| Archive | The page of the runs that ended, of all repos | hash `#archive`, one run at `#archive/<id>` |
| Archive link | The way to the Archive, at the bottom of the sidebar | `ArchiveLink` |
| Main column | Everything beside the sidebar | `MainColumn` |
| Run header | Title, progress, and actions of the open run. Also the status, on a page with no run flow | `RunHeader` |
| Progress strip | One segment for each slot, in the run header of a run with two slots or more | `ProgressStrip` |
| Auto-continue switch | Turns auto-continue on or off for a run | `AutoContinueSwitch` |
| Header menu | The ⋯ menu in the run header | `HeaderMenu` |
| Run flow | The diagram of a run: agent cards from left to right, joined by arrows | `RunFlow`, `CardDiagram` |
| Run flow canvas | The framed box with a dot grid that shows the run flow. You pan and zoom it, and change nothing in it | `FlowCanvas` |
| Zoom bar | The zoom level and the four view buttons, at the canvas's bottom left | `ZoomBar` |
| Canvas handle | Resizes the run flow canvas | `CanvasHandle` |
| Agent card | One agent or one act of the user in the run flow, such as Engineer or Merge | `FlowCard` |
| Slot | One place on the path. It holds the cards that work side by side | `FlowSlot` |
| Stack | The finished cards of a slot as one card with their number. The last to finish is on top | `slotParts` |
| Shared background | The quiet fill behind the boxes of one slot | `backgrounds` |
| Start card | The only card of a run whose work has not begun | key `start` |
| Current card | The card where the run is: one that needs you or is blocked, else the first live one, else the next one | `currentCard` |
| Side panel | The place beside the run flow for one thing at a time: a terminal, an agent's log, or the list of a stack | `FlowSplit`, `useSidePanel` |
| Agent log | What an agent did, line by line, in the side panel | `AgentLog` |
| Agent list | The finished agents of a stack, in the side panel | `AgentList` |
| Status word | The run's dot and word, on the run flow | `Status` in `FlowCanvas` and `RunFlow` |
| Flow border | The color of the folded flow's line, from the run's state | `flowTone`, `FlowTone` |
| Edge | A connection between two nodes, in the run flow or on the wave board | `CanvasEdge`, `DrawnEdge` |
| Back arrow | The arrow under the cards, for work that goes back | `FlowBack` |
| Flow summary | The one line that replaces the run flow in a narrow main column | `FlowSummary`, `cardSummary` |
| Next step card | What the run needs from you now. Not a card of the run flow | `NextStepCard` |
| Next step button | Moves a stopped run on: **Continue**, **Go**, **Resume autopilot**, or **Resume** | `NextStepButton` |
| Stop bar | What takes the place of a terminal whose session ended: which work it was, whether it is finished, **Resume**, and **Archive** | `StopBarPanel` |
| Session list | Picks the session that the Terminal tab of a repo page shows | `SessionPicker` |
| Send trouble card | The Next step card after the app typed a word and Claude did not receive exactly that word | tier `trouble` |
| New session page | Where work starts: the repo, the text, and a skill if the user wants one | `NewSessionPage` |
| Skill buttons | The small round buttons under "Use a skill" on the New session page. None is picked at first: the text then starts a talk | `ToggleGroup`, `ToggleGroupButton` |
| Wave board | The slices of a sprint and their dependencies. `WaveBoardView` is its data | `WaveBoard` |
| Wave column | The slices of one wave | `WaveColumn` (type) |
| Slice card | One node of the wave board. `SliceCardView` is its data | `SliceCard` |
| Critical edge | An edge on the longest chain of slices | `critical` |
| Engineer view | Details and live timeline of one engineer | `EngineerView` |
| File viewer | Shows one file in the whole window | `ViewerScreen` |
| Inline panel | A panel that opens in the page, not in a dialog | `InlinePanel`, `InlinePanelActions` |
| Stack layers | The empty edges behind a card that stands for several. The urgent banner steps them 8 px, the run flow 6 px | `StackLayers` |
| Dialog | A box over the page | `AppDialog` |
| Confirm dialog | A yes-or-no dialog | `ConfirmDialog` |
| Archive message | The short message in the corner after Archive by hand | `ArchiveMessage` |
| Alert message | An error that is not about one field | `AlertMessage` |

## Layout

- Center the main content column in the space beside the sidebar: give it a max-width and `margin-inline: auto`, so the empty space splits evenly on both sides. Never let a capped column hug the left edge with a large empty area on the right.
- Pick the cap by content type: screen 1 uses one shared column as wide as the run flow (about 1120 px max), with text inside cards capped near 72ch; the wave board may use the full width. Settings and the New session page are 720 px wide.
- The New session page, from top to bottom: the heading, the repo list, the text field, the label "Use a skill" with the line of the picked skill beside it, the skill buttons, any error, then **Start** at the right. What concerns the repo's workflow comes last, under a line: the version, **Use**, and the setup offer with its warning before **Set up**.
- Nothing on the New session page ever covers the text field. The skills are all in view, and the repo list opens upward, over the heading.
- Nothing on the New session page moves when a skill's line, or the line about a text that is too long, comes or goes. The first shares the label's row, so it must fit there at 320 px. The second is beside **Start**. In a narrow column it is above **Start**, and its room is always kept.
- When the page is under 768 px wide (`@max-3xl/app`), the sidebar stacks above the main column instead of squeezing beside it. The app's window is at least 800 px wide, so the app always shows the two columns.
- The sidebar, from top to bottom: the logo, **New session** at full width, the runs list, then **Archive**, then **Add repo** and **Settings**. Only the runs list scrolls.
- Runs are grouped by repo, on two levels only. The repos keep one order, by name: no activity, state, or pick moves one, so each + stays in its place. Inside a repo, the newest activity is first.
- The ⋯ and the + on a repo row show on hover, on focus, and on a touch screen, the ⋯ left of the +. Their places are always kept, on one rail at the right.
- A sidebar run is a plain row, not a card. Its sign starts under its repo's name (32 px), so the two levels are clear. Its fill for hover and for the open run covers the full width of the list. Its name takes as many lines as it needs, and is never cut.
- A temporary name is in the muted text color (`text-muted-foreground`), in the sidebar and in the run header's title, also when the run is open or needs you. Claude's title or a rename brings the normal color. It says that the name can still change.
- A muted line under a repo's name says `No runs yet`, or why the app can't show its runs.
- The chevron folds a repo, and each browser keeps the fold. The name opens the repo page. A folded repo shows an orange dot when one of its runs needs you or is blocked. When it holds the open run, its row has the fill of a selected run.
- Two repos with one name show, after the name, the folder that each is in.
- The sidebar is resizable on wider screens (200–400 px, 260 by default, kept per browser); the main column stays centred in the space left, and the page never scrolls sideways. The handle is off where the sidebar stacks.
- Under 384 px of main column (`@sm/main`), the run flow folds to the flow summary: one line that names the current card.
- The run flow sits in the run flow canvas: a box as wide as the shared column, with the page color, a thin border, and a dot grid.
- The run flow canvas is 500 px high by default for every run, so the Next step card stays in the same place. The canvas handle on its bottom edge resizes it from 300 to 600 px. The height is one for all runs, and each browser keeps it. The handle lies on the border and below it, never over the canvas.
- On the canvas, a card is 188 px wide, at every width of the page, and at least 84 px high. Slots sit 44 px apart, and the boxes in a slot 10 px apart. Every slot is centered on one line, where the arrows run. So five slots fit the 1120 px column at about 95%.
- The canvas opens on the whole flow when it fits at 75% zoom or more. Below that, it opens at 100%, centered on the current card. The whole flow never sits under the zoom bar or the status word.
- The status word sits in the top right corner of the run flow canvas, with its dot. It takes no pointer events. In a narrow main column, it sits in the flow summary line instead, also while the flow is open.
- **Flow border:** the run flow canvas always has the plain border, in every state. Only cards have a color: a softer blue on a card that works (45% of the status color, mixed into `--border`), the full orange on one that needs you, and the full red on a blocked one. So what needs you stands out first. While the flow is folded, no card shows, so the flow summary line has the color of the run's state: red, orange, or green when finished, at 45%. A border never pulses.
- The canvas follows the current card until the user pans or zooms. **Go to the current step** turns that on again. A Board refresh with the same current card moves the view only when a new card doesn't fit in it. The line of the arrows stays in place when a slot gets higher. While the canvas gets higher or lower, the view keeps what it shows: the current card in the middle, the whole flow, or the place the user moved it to.
- The plain wheel scrolls the page. Ctrl and the wheel zooms the canvas.
- **Side panel:** it shows one thing at a time, beside the run flow: a terminal (desktop app only), a log, or a list. What opens last takes the place of what shows, and the panel doesn't close in between.
  - **What a press opens.** A card is a real button only when it has one of these. The first match counts:

    | Card | Desktop app | Browser version |
    |---|---|---|
    | Needs you in a terminal | That terminal, ready to type | Its agent's log |
    | Has an agent's log | The log | The log |
    | Any other, such as Merge, a blocked card with no agent, or a card that is not started | No button | No button |

  - A stack is always a button, and it opens its list. A drag from a card pans the canvas.
  - The card or the stack that the panel belongs to is marked: it has the hover fill. That is the pressed one, or the stack once the card is on it. After **Start** or **Open terminal**, it is the first orange card with that session. When two orange cards share a session, a press on the other one moves the mark and gives the focus to the terminal.
  - Close, a second press on the marked card or stack, leaving the run, and a reload close the panel. A marked card that asks by now opens its terminal instead.
  - The focus then goes to the marked card, to its stack, or to the run's title when neither is a button. A panel that closes by itself moves the focus only if it had it.
  - From 768 px of main column (`@3xl/main`), the flow is at the left, and the panel takes the rest, as high as the canvas. The flow takes 40% at first. The handle in the gap between them changes that, and works as the sidebar's does: a drag, Left and Right, and Home or a double-click to reset. The browser remembers it as a share, one for all runs. The flow keeps 320 px and the panel 432 px, in every window. During a drag, the terminal waits and takes its new size once, at the end. In a narrower column, the panel goes under the flow. It is never inside the pan and zoom area.
  - The move takes 200 ms. The flow slides, and the marked card, else the current one, stays in view, also when the user had moved the view. Nothing outside the box moves. A press during the move turns it around. With reduced motion, everything changes at once.
  - The page scrolls only as far as the panel needs to be in the window.
- **A log or a list in the side panel:**
  - It takes the focus on its title, and Escape closes it. It can show beside an open tab, also the Terminal tab.
  - **Log:** the title is the card's name, with its work and its time below. Under the log, a link opens Claude's terminal in the same place, when the desktop app has that session on this run. The log shows only tool names and short safe summaries.
  - A log stays when its agent finishes, joins the stack, asks, or is dispatched again. It never turns into a terminal by itself. It closes when its card or its log is gone.
  - **List:** the title has the number, and the rows are the stack, newest first. A row opens that agent's log, with **Back to the list** above it, which gives the focus back to the row. A row with no log is plain text. The list follows its stack, down to the last card.
  - A long log or list scrolls inside the panel.
- **A terminal in the side panel** (desktop app only):
  - After **Start**, it is open from the first moment, though no card needs you.
  - In a narrow column, it is as high as in its tab.
  - It has no title and no status line: the flow and the sidebar say how the session is. Close is over its top right corner, left of the scroll bar. A terminal that ended has the title "Terminal" beside Close, so Close never covers the stop bar.
  - A session has one terminal on the page: the side panel's terminal and the Terminal tab never show together. The Terminal tab closes it, and so does a session that is gone. Escape belongs to Claude.
  - A key that is still down when the focus moves into a terminal sends nothing to Claude until it is up. This covers every way in: the card, the link under a log, **Open terminal**, **Start**, and **Resume**.
  - It stays open when Claude goes on, when the run gets its plan, and when another session asks.
  - The session gets its size once: after the move, or when the terminal takes the place of a log.
- Under 672 px of main column (`@2xl/main`), the engineer view's two columns stack.
- When the file viewer's page is under 768 px wide (`@3xl/app`), a dropdown above the frame takes the place of the file list.
- Every width rule follows a named container, never the window. See **Tailwind**.

### Agent cards

The design is [agent-cards-choices.html](.openaflow/workflows/claude-pod/state/design-drafts/agent-cards-choices.html), part **The design**.

- **A card**, from top to bottom: its sign and its name, an icon with who does it (`Claude`, `Claude, with you`, or `you`), and one line of detail. The card where the run is now can have one more line (see **Still running**). No captions, and no sprint or wave.
- **The path of a plan:** Researcher, Plan, Engineer, Final review, and Merge, then Merge to main in a repo with a staging branch. **A one-off run:** Engineer, Reviewer, and Merge.
- **Side by side:** each engineer that isn't finished has its own card, one above the other. Its detail is the title of its work.
- **Stack:** two or more finished cards of a slot become one, above the others. It has their number. The edges of one more card, or of two from three on, show behind it, each 6 px down and to the right, as on the urgent banner. The top card gives up that room, so the stack is as wide as a card. It shows the detail of its top card, or words for all of them (`stackSays`) when data proves them. One finished card is a normal card. A card that waits, needs you, or failed never goes on the stack.
- **Shared background:** the raised fill, 12 px around the boxes of a slot, only with two boxes or more. A stack counts as one box. It is never a button.
- **Arrows:** one from each slot to the next, from and to the shared background when there is one. An arrow is bright (`--muted-foreground`) up to where the run got to, and faint (`--line`) ahead.
- **The review of a plan** says `the whole plan`, then `waits for the fixes`, `checks the fixes`, and `passed`. When it still finds a problem and pod hands over, it is orange: `1 problem left`. Merge then waits. The reviewer of a one-off run follows the same rules, but it shows its time in the first review.
- **Back arrow:** under the cards, from the review to the engineers, with its words below. There is one arrow, however often work goes back. At rest it is faint: `fixes, if needed`, or `2 fixes made`. While work goes back it is blue (`--running`): `2 fixes needed`. It counts from the second time on: `1 fix needed · 2nd time`. When the review found nothing, the arrow is gone. The flow never says "round".
- **Start:** a run whose work has not begun shows only the Start card. The cards take its place when the plan is written, or when the first agent starts. The box, its height, the side panel, and the open tab stay. In an open talk the card is at rest when Claude's turn ends, and before the first message. It is done only when the session has ended.
- Cards, slots, stacks, and arrows are general: only pod's translator (`run-cards.ts`) knows pod's words. `general-steps.test.ts` checks this.

### Card signs

Each state of a card has its own sign, so color is never the only sign. The flow summary uses the same signs and words.

| State | Sign | Meaning |
|---|---|---|
| Waiting | Empty circle | Nothing of it has begun. It means only that |
| Running | Turning blue ring, the one of the sidebar (`StatusSign`), as large as the other signs. With reduced motion it stands still | Claude works on it, or prepares it |
| On hold (`held`) | Blue half circle (`Contrast`) | Its work is done for now, and it waits for something. The card says for what, and keeps the plain border |
| Needs you | Alert | It needs you |
| Blocked | Circle with a slash (`Ban`) | It is blocked |
| At rest (`idle`) | Solid gray dot, the one of "idle" in the corner of the flow | It is open, and nothing works on it now, such as a talk after Claude's answer. The card keeps the plain border |
| Done | Check | It happened, and it is over |
| Skipped | Circle with a line across (`CircleMinus`) | It will not run. The card says `Skipped · <reason>`, or only `Skipped` when the reason isn't known |
| Unknown | Question mark | It began or should have ended, and the result can't be read |

- **One card is always live** while Claude works, also between two agents: the current card then says that Claude prepares it. When every card is done, the last one says that Claude finishes up. An idle run has no live card.
- When a run needs you, a card is orange, and it says why in a few plain words, such as `asks for permission`, `has a question`, or `has a plan for you to approve`. The Next step card says the same. When the app can't tell which engineer asks, all working engineers are orange. A card with a PR to merge names the PR.
- The flow and the strip show the run's settled cards, so they always agree with the status word.
- Text on a card is for the user: plain words, with no option names or code words.
- Dim a card by color, never by opacity. A skipped card is dimmed as a whole: the page color as its fill, and muted text. A waiting card keeps the fill and the normal text color on its label, so the two differ clearly. An unknown card's label is muted.

## Archive

- **Archive link:** a plain link under the runs list, with the number of runs that finished since the user last saw them. With none, only the word shows. The link's name says the number. With no run store, there is no link.
- **The list:** one list of all repos under `Today`, `Yesterday`, then the date, newest first. A row has a sign (a green check for a finished run, an empty circle for one that the user archived), the name, the repo and the kind of work, then the PR or `Archived by you`. A new run has a `new` tag until the user leaves the Archive. An empty Archive says so in one line.
- **One run:** read-only. **Back to the Archive**, then the name, the repo and the kind of work, when it started and ended, `Archived by you`, the PR, **Restore** for a run that can come back, and what was left behind. Then the saved steps in the run flow canvas, and the last terminal screen as text. A finished run has the word `finished`. Only a stack opens something: its list. The page says so when no steps or no screen were saved, or when the run isn't in the Archive.
- **Restore:** an outline button. After a press it is off, and the run's page opens when the run is back in the sidebar, unless the user went to another page. A refusal or a failure says why under the button.
- In the main column, the list has the width of the Settings page, and one run has the width of the run page.
- **A finished run** stays while its page is open, in every view: the wave board, an engineer, and the file viewer too. It moves when the user goes to another page, with no message. A finished run whose page isn't open moves at once.
- **Archive by hand:** **Archive this run** in the ⋯ menu, or **Archive** on the stop bar. One press archives. The page then goes to the next run in the sidebar, or to the page of the repo when there is none, with the focus on its title. If the user opened another page meanwhile, that one stays.
- **It asks first** only when a session of the run is at work. The dialog says why: Claude works, Claude asks something, the terminal may have text that isn't sent, or the app can't tell. It says that the session ends and that nothing is deleted. The buttons are Cancel, with the focus, and **End the session and archive**.
- **The message after it** (`archive-message`): one line in the bottom right corner, with the run's name in quotes, a link to it in the Archive, and Close. It lies over the page, so nothing moves. It is a `role="status"` and never takes the focus. It leaves after 8 s, and stays while the pointer or the focus is on it. The next Archive replaces it. A failed Archive shows the alert box there, or under the stop bar when it was pressed there.

## Stop bar

- The stop bar takes the place of a terminal whose session ended, in the Terminal tab and in the side panel, over the faded last screen.
- It says three plain facts, from top to bottom:
  1. **Which work:** the run's name in bold, and its kind. Then why the Claude session stopped, with the session's dot, and when. A time on another day has its date.
  2. **Is it finished:** `Finished.`, `Not finished yet` with what it still waits for, or, for work with no PR, that only the user can say so.
  3. **What the buttons do:** Resume goes on with the same conversation. Archive moves the run out of the sidebar, and deletes nothing. When Resume can't start, the reason takes the place of its line.
- The buttons are in one row under the text: **Resume** as the main button, then **Archive** as `variant="outline"`. While one of them runs, both are off.
- On the page of a repo, a session that is in no run says so. It has no Archive.
- **A session that gets a run while the repo page shows it** stays there until the user leaves the page: the same terminal, the same focus, and nothing over it moves. The new run is in the sidebar. The stop bar then names that run, with **Resume** only: **Archive** is on the run's page.
- **Session list:** an archived run can leave its session open, and it then shows on the repo page. With more than one, a `Select` over the terminal lists each open session, newest first: the name of its run, and in muted text when it started. With one, there is no list. A pick leaves the focus on the list, so the next key never goes to Claude.

## Tailwind

Every screen is Tailwind classes in its markup. No screen has a CSS file of its own.

### Classes

- Write the layout as classes on the element. Take a stock size first. A value of your own, such as `max-w-[72ch]`, needs a reason. 13 px text is `text-[0.8125rem]`, because Tailwind has no stock 13 px size.
- When a pattern repeats, make it a component in `packages/web/src/components`, or a `cva` variant set. First look for a part that exists: `Card`, `Status`, `Tag`, `Eyebrow`, `DotLine`, `FieldError`, `Facts`, `InlinePanel`, `StackLayers`, and `AlertMessage`.
- Never use `@apply`. It hides the styles in a CSS file again.
- Write each class name whole, in a `.tsx` file. Tailwind reads the source as text, so it can't see a name built from parts, such as `bg-${state}`. Map each state to a whole class string.
- Name a constant that holds classes `*Class`. The lint finds it by that name.
- Join classes with `cn()`. When two classes clash, the last one wins. Without `cn()`, the wrong one can win.
- Give each heading its own size with a class. The base rules set none.
- Tests find a part by its role, its name, or its words, else by `data-slot`. Never find a part by its class.

### Named containers

A layout follows a named container, not the window, because the sidebar resizes while the window doesn't.

| Container | What it is | Sizes in use |
|-----------|------------|--------------|
| `@container/app` | The page | 768 px (`@3xl/app`): the sidebar goes on top, and the file viewer shows its dropdown. 448 px (`@md/app`): less padding |
| `@container/main` | The main column: the run, the wave board, and settings | 768 px (`@3xl/main`): the side panel. 768 px, 672 px (`@2xl/main`), and 576 px (`@xl/main`): the urgent banner. 672 px: the engineer view. 512 px (`@lg/main`): the Log and the Waiting actions. 384 px (`@sm/main`): the flow, and full-width buttons |

- Take a stock Tailwind size first. Add a `--container-*` size in `theme/index.css` only where no stock size works, and name it for its use. There is none now.
- Never use a viewport width query: no `sm:`, `md:`, or `max-lg:` class, no `@media` on a width, and no `matchMedia` on a width. Only the classes of the stock parts in `components/ui` keep theirs. `prefers-color-scheme`, `prefers-reduced-motion`, and `hover` queries are fine.
- An element can't query itself. So the padding of the main column reads `app`, not `main`.
- Put a container on a block that stretches, or give it a width. A container that takes its width from its content collapses to 0.
- A dialog renders outside `app` and `main`, so it can't use them.
- When code needs the same switch as the classes, measure the same container with a `ResizeObserver` (`RunFlow.tsx`, `ViewerScreen.tsx`). Keep the number beside the classes.

The reason for each size is in `decisions.md`: [the run screen](.openaflow/workflows/claude-pod/state/decisions.md#2026-12-21--run-screen-layouts-named-containers-and-their-sizes-human-with-agent-defaults) and [the other screens](.openaflow/workflows/claude-pod/state/decisions.md#2026-12-22--the-other-screens-on-classes-and-the-end-of-the-old-layer-human-with-agent-defaults).

### Plain CSS

Plain CSS is only for what a class can't express. This is the whole list:

- `theme/index.css`: the theme's names, the layers, the element rules (page, headings, links, focus ring, reduced motion), and the keyframes.
- `theme/tokens.css` and `theme/fonts.css`: the values and the fonts.
- `theme/plain/connectors.css`: the edges of the run flow and of the wave board.
- `theme/plain/terminal.css`: xterm's own elements.
- The stylesheets that xterm and React Flow ship. `plain-css-layer.ts` puts them in the `plain` layer. React Flow's own layer would otherwise beat every class.

Rules for these files:

- A plain rule finds its part by `data-slot`, and its colors come from `var(--token)`.
- Import a `theme/plain/` file from the component that needs it, never from `index.css`. An `@import` there gets no layer, so the file would beat every class.
- The layers, lowest first, are `theme`, `base`, `plain`, `components`, and `utilities`. So a class always beats plain CSS and an element rule.
- A new CSS file anywhere fails `css-files.test.ts`. If you need one, change that test and this list together.

### What the checks catch

- `pnpm lint` fails on a class that Tailwind doesn't know, on two classes that conflict, on a duplicate, and on a wrong order. A class that only a CSS file styles counts as unknown. `pnpm exec oxlint --fix` puts classes in order.
- The lint does not see classes in an array that you join by hand, or a conflict between two strings of one `cn()` call. Check those by eye.
- `css-files.test.ts` fails on a new CSS file, `@apply`, a viewport width query, and an old color name.

## Components

Plan `shadcn-migration` moved every control to stock shadcn. Plan `shadcn-look` puts our theme on top of it ([decision](.openaflow/workflows/claude-pod/state/decisions.md#2026-12-21--shadcn-look-calm-black-the-blue-ring-and-the-auto-continue-switch-human-with-two-agent-defaults)).

- Every control is a stock shadcn component (Nova style, on Base UI) from `packages/web/src/components/ui`. Never draw a control in CSS.
- Our theme sets the colors, the fills, the focus ring, the menu, and the dialog. The rules below say how.
- For everything else, use the stock props, variants, and Tailwind classes first. A custom value needs a comment with the reason. Add no wrapper to make a component fit an old layout. A small misfit may stay: list it under **Accepted misfits**. Broken behavior, unreadable text, and sideways scroll do not.
- Pick the button variant by its job:
  - The one main action: `Button` (the default variant). A screen part has one at most.
  - Other actions, and Cancel in a dialog: `variant="outline"`.
  - Icon-only buttons such as ⋯, Cancel or Close in an inline panel, and other quiet actions such as Back, Copy, and the triage buttons: `variant="ghost"`.
  - The action of a dialog that removes something: `variant="destructive-solid"` (white text on a solid red).
  - An item that removes something in a menu: `DropdownMenuItem` with `variant="destructive"` (see **Menus**).
  - The stock `Button` `variant="destructive"` stays in the kit, but nothing uses it.
  - Smaller: the same variant with `size="sm"`. Icon only: `size="icon"` or `size="icon-sm"`, with an `aria-label`.
- A button is 32 px tall, or 28 px with `size="sm"` or `size="icon-sm"`, at every width. Buttons side by side have the same size.
- The fill of a `ghost` button reaches the edge of its box (`bg-clip-border`), so it is as tall as an outline button beside it.
- On a dark background, a bright filled button looks larger than an outline button of the same size (the irradiation illusion). Never resize one to fix it: both keep the same height. The outline button's border is `--line`, one step stronger than `--border`, so its edge is easy to see. The filled button stays the stronger one ([choices](.openaflow/workflows/claude-pod/state/design-drafts/second-button-choices.html), 2026-12-26; not chosen: the raised fill, with or without the border, because it already means selected or open).
- `Button` is `type="button"` by default. A form's submit needs `type="submit"`.
- A link that looks like a button stays a link: `<a className={buttonVariants({ … })}>`. When it adds classes that clash with the variant's own, wrap them in `cn()`, so the added class wins. Without `cn()`, both classes stay and the wrong one can win.
- Fields are `Input` and `Textarea`. A list to pick from is `Select`. A choice of one or none of a few, all in view, is a `ToggleGroup` of `ToggleGroupButton`: small round buttons, where the picked one is filled as the primary button, and a second press clears it. They are 44 px high on a touch screen. An on/off setting is `Switch` with a `Label`. A filter that stays pressed is `Toggle`. A part that opens and closes in place is `Collapsible`, with its layout classes.
- A setting that changes how a run behaves is a `Switch` with its `Label` where you watch the run, never hidden in a menu. See **Auto-continue**.
- Everything that you can press has the pointer (`cursor: pointer`): buttons, tabs, switches, and the items of a menu or a list. A disabled one keeps the arrow. The rule is in the base layer of `theme/index.css`, so no button needs its own class.

### Theme

Our theme is the Calm black palette (plan `shadcn-look`, pick 1 a) on shadcn's own names. The values are in `packages/web/src/theme/tokens.css`, and `contrast.test.ts` pins them.

| Role | Names | Light | Dark |
|------|-------|-------|------|
| Page | `--background` | `#ffffff` | `#000000` |
| Fill | `--card`, `--popover` | `#f5f5f5` | `#0f0f0f` |
| Raised fill (`bg-raised`) | `--secondary`, `--muted` | `#ebebeb` | `#1a1a1a` |
| Hover (`bg-hover`) | `--accent` | `#e8e8e8` | `#202020` |
| Border | `--border`, `--input` | `#e2e2e2` | `#262626` |
| Strong line | `--line` | `#d4d4d4` | `#404040` |
| Text | `--foreground`, each `*-foreground` of a fill | `#171717` | `#ededed` |
| Muted text | `--muted-foreground` | `#636363` | `#a1a1a1` |
| Primary button | `--primary` / `--primary-foreground` | `#171717` / `#ffffff` | `#ededed` / `#0a0a0a` |
| Focus ring, and the link hover | `--ring` | `#0068d6` | `#52a8ff` |
| Red text | `--destructive` | `#c10007` | `#ff6467` |
| Solid red button | `--destructive-solid` | `#d0262f` | `#d0262f` |

- **Fills, not borders, mark a group.** Four steps go up from the page: the page, the fill, the raised fill, and the hover.
  - **The fill:** the sidebar, the `Card` component, the agent cards, the Next step card, the Log blocks, the menu panel, the `Select` list, and the dialog's details box.
  - **The raised fill:** the hover on a sidebar run, a pressed `Toggle`, an open `Select` trigger, a button with `aria-expanded`, the shared background of agent cards, and the theme segment that is on.
  - **The hover:** the hover on a ghost or outline `Button`, a `Toggle`, and a `Tabs` trigger, at full strength in both themes (`bg-hover`). Also an agent card under the pointer or marked as open, the menu item that has keyboard focus, and the selected sidebar run: the raised fill is too faint on the sidebar's own fill. The `Select` trigger keeps the stock hover.
- Every box on a fill or on the page has the fill and a thin `--border` border: an agent card, the Next step card (`Card`), a wave board card, a Log block, an Other activity row, the engineer view's timeline, and the dialog's details box. The fill alone was too faint (human, 2026-12-21). The sidebar, the menu panel, and the `Select` list keep their own edges. These parts also have a border:
  - The wave board's frame has the fill and a border. A wave board card in it is the page color with a border. The open card has the hover fill and a border in the text color.
  - An inline panel (`InlinePanel`) keeps its border, because it can open inside a card of the same fill.
  - The Nothing to do card (`Card` with `calm`) is transparent, with a dashed outline.
  - An agent card that is live, waits on you, or is blocked has its border in its status color.
- Tailwind names for our own colors: `raised`, `hover`, `line`, `faint`, `destructive-solid`, and the five status names `blocked`, `needs-you`, `running`, `ready`, and `idle` (`bg-raised`, `border-line`, and so on).
- Use only shadcn's names and those. One color has one name. The names from before shadcn are gone, and `css-files.test.ts` fails on them.
- The five status colors (`--blocked`, `--needs-you`, `--running`, `--ready`, `--idle`) color dots and marks, never text. Red text is `--destructive`.
- When a `Switch` is on, it fills with `--ring`, the blue. This applies to every switch.
- Scripts read some values outside the CSS: `--card`, `--foreground`, `--ring`, and `--line` (the terminal), and the dark `--needs-you` (the tray icon). Keep each one a plain `#rrggbb`, and keep the shape of the `[data-theme="dark"] {` block. Both dark blocks hold the same values.

### Focus

- Every button, field, tab, toggle, switch, select trigger, link, and card shows a 2 px ring in `--ring` with a 2 px gap, on `:focus-visible` only. A mouse click shows no ring.
- In `components/ui`, the ring is `focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring`. Never use the stock `ring-3 ring-ring/50` halo.
- Everywhere else, such as a link or a wave board card, the ring comes from the `:focus-visible` rule in `theme/index.css`. Add no ring class there.
- A field with `aria-invalid` keeps the stock red border and red ring.
- A menu item that has keyboard focus shows only the hover fill, with no ring. The ⋯ button shows the ring.
- The theme segment that has keyboard focus is the one menu item with a ring: the blue 2 px ring, drawn inside the segment (`-outline-offset-2`, on `:focus-visible:not(:hover)`). The hover fill and the raised fill of the pick look almost the same, so a fill alone could not show the focus.

### Icons

- Every icon is from `lucide-react`. Never use a second icon set or a text glyph (`+`, `⋯`, `↑`) as an icon.
- In a `Button`, mark the icon `data-icon="inline-start"` or `"inline-end"`, so the stock padding balances it. Elsewhere use `size-4`.
- Lucide hides its icons from screen readers. Do not undo that.

### Tabs

- The run screen's tabs are the stock `Tabs` with the `line` variant. All tabs can be closed (`value={null}`).
- A press on a closed tab opens it. The press that opens the Terminal tab also scrolls the page until the terminal, or the stop bar of an ended session, is in the window. The focus stays on the tab. A tab that opens by itself, or after a reload, scrolls nothing. A press on the open tab closes it, also with Enter and Space. Arrow keys only move focus. With all tabs closed, the Tab key still reaches the tab bar.
- A tab has `role="tab"` and `aria-selected`. Tests find tabs by role and name.

### Status

- On the run flow, in the run header, and on every card in the main column, a status is a dot and a word, never color alone.
- A run's status is on its page exactly once: on the run flow, or, on a page with no flow (a repo page, the wave board view), at the right end of the run header's title row.
- A run whose Claude only talks with you reads idle when its turn ends by itself. After you answer a `BLOCKED`, the run is no longer red: it reads as its session does.
- In the sidebar, a status is a sign with no word. Each has its own shape, so color is never the only sign: a turning blue ring is running, a solid orange dot needs you, a red dot with an exclamation mark is blocked, a hollow gray circle is idle, and a green check is merged or finished. Hover shows the word, and the link's name says it. A run that works or needs you after its PR merged keeps its own sign, and its word adds `PR merged`. With reduced motion the ring stands still.
- The name of a run that needs you is bold.
- The title is the run's name, and on a repo page the repo's name. The small line under it (the meta line) holds the repo, the kind (`Plan`, `Task`, or `Fix`), the plan's own title when the run has another name, and when the run started. A run with no plan has its kind of work there, when that isn't its name.
- Rename a run in place: a double-click on the title, or the pencil button beside it, turns the title into a field with the name selected. Enter or leaving the field saves, and Escape cancels. The pencil shows on hover, on focus, and on a touch screen. A repo page has no rename.
- When a run gets its plan, or joins another run, its page stays: the same terminal, the same focus, and the same open tab. The cards take the place of Start in the same box, and the hash changes.
- The run header's title row holds the title and the meta line, then the status on a page with no flow, then ⋯. The status word, on the flow or in the header, is the one that the sidebar says for that run (`runChip`). A repo page shows the status of its session. With no session, it shows only why the app can't read the repo's docs.

### Auto-continue

- Auto-continue is a small `Switch` with its `Label`, `Auto-continue`. It sits in the run header's progress row (`role="group"`, named "Run progress"), just before the wave board link, or at the row's right end when there is no link.
- It has the role `switch` and the name `Auto-continue`, and it is checked while Auto-continue is on. A click, Space, Enter, or a press on the label each toggle it once.
- Where it shows:
  - A plan run: the progress row holds the strip, the wave, the switch, and the wave board link.
  - A fix run or a task run: the progress row holds the strip and the switch.
  - The wave board view: the switch shows, with no wave board link.
  - A run with no plan, and a repo page: no switch, and no progress row when the row has nothing else.
- While it saves, the switch is `aria-disabled`, not `disabled`, so it keeps keyboard focus. It looks faded and ignores presses.
- A failed save shows one message (`role="alert"`), and the switch goes back to its value before. The next press clears the message.
- While it is on, the sidebar run shows a small blue fast-forward icon after its name.

### Next step buttons

- The Next step button is the main button of the Next step card, with **Open terminal** after it. A row in the Waiting tab has the same two buttons, both `variant="outline"` and `size="sm"`.
- One press does one thing. **Resume** only starts the session again. The card then shows the button for the word.
- While the request runs, the button reads `Sending…` or `Resuming…`. After a press that worked, it stays off until the run moves on, for 60 seconds at most.
- A word that Claude received joins the card's list as `Sent <text> · HH:MM`.
- When nothing was typed, one line under the buttons says why and what to do, with the needs-you dot. The button works again. A request that failed shows the alert box instead.
- Never tell the user to delete text in the terminal as the way to go on. The app can't see that the text is gone.
- The send trouble card comes before everything but a `BLOCKED`. It says what happened and that Auto-continue is off for the run. It has **Open terminal** only. While it shows, nothing else on the run offers to send.
- The browser version has no Next step button and no **Open terminal**. It shows the line that names the desktop app.
- A run whose chat is in another terminal has **Copy** and **Run it yourself**, and nothing that sends.
- **Open terminal** opens the session that the card or the row talks about, also when the run has a newer open one: in the side panel when an orange card has that session or the panel shows it already, else in the Terminal tab. The page keeps that session until the user leaves the run, or the session is gone. The page scrolls until the whole terminal, or the stop bar of an ended session, is in the window.

### Still running

- While a background command is left after Claude's turn ended, the Next step card and the card where the run is now have one more muted line under their detail: **Still running: 1 background command**. Both show it and drop it together. On a stack, the stack has it. It has the number and never the command's text, so it has one length. It is no status, so it has no dot, and the sign of the card stays: a command alone never gives the turning ring.

### Finished card

- The Next step card of a finished run says **Finished**, that the run moves to the Archive when you leave the page, and what was left behind.
- Its buttons are **Start another** (`Plus`), the main button, which opens the New session page for the repo, and **Open PR**, when the PR has a link. While Claude asks something in the run's session, the card says so, and **Open terminal** comes first as the main button.
- The browser version has only **Open PR**.
- The page, the flow, the tabs, and an open terminal don't move when a run finishes.

### Menus

- Menus are the stock `DropdownMenu`. The panel is the fill (`bg-popover`) with a 1 px `border-border` border and `shadow-lg`. The header menu is `w-64`. The repo menu keeps the stock width. The file viewer's menu uses the same panel.
- The header's ⋯ menu, from top to bottom. The rules for when each part shows do not change.
  1. The theme switch: System (`Monitor`), Dark (`Moon`), and Light (`Sun`), as three segments in one row.
  2. `Ports` at the left, with its number in mono at the right. It is a label, and it takes no focus.
  3. A separator.
  4. Archive this run (`Archive`), on each saved run. It isn't red, because it removes nothing. Then Remove repo (`Trash2`), as `variant="destructive"`.
- The repo menu has New session (`Plus`), a separator, then Remove repo (`Trash2`), as `variant="destructive"`.
- An item that removes something uses `variant="destructive"` and comes last, after a separator.
- **The theme switch:**
  - Each segment is a `DropdownMenuRadioItem` in a `DropdownMenuRadioGroup`. It keeps the role `menuitemradio`, its name (`System`, `Dark`, or `Light`), and its checked state. The group's name stays `Theme`, with its label `sr-only`.
  - The row sits on a page-colored track with a border. The segment that is on has the raised fill, with no check mark. The others use muted text.
- **Keys:**
  - Up and Down move through every item in order, the three segments too, and skip `Ports`. They wrap.
  - Left and Right never close the menu and never pick.
  - Enter, Space, or a click on a segment applies and saves the theme at once, and the menu stays open. A pick of the segment that is already on changes nothing.
  - Escape closes the menu and returns focus to ⋯.
  - Every other item closes the menu when you pick it.

### Dialogs

- Every dialog is `AppDialog` (`components/AppDialog.tsx`) on the stock `Dialog`. It has no X button: each dialog has its own Cancel or Close.
- **Panel:** the page color (`bg-background`) with a 1 px border and `shadow-lg`. It is `sm:max-w-lg` wide, with the stock `max-w-[calc(100%-2rem)]` below that. Nothing scrolls sideways at 375 px.
- **Behind the panel:** a solid `bg-black/50` dim, with no blur. On the black page in dark the dim shows little, so the panel's border sets it apart.
- **Details:** the facts (the `Facts` component) sit in a box with the fill (`--card`) and a thin `--border` border.
- **Footer:** no band and no top border. The buttons sit at the bottom right: Cancel first, as `variant="outline"`, and the action last, as `Button`. A removal (Remove repo), and an action that ends a session at work, uses `variant="destructive-solid"`. On a phone the buttons stack, with the action on top.
- Escape or a press outside closes the dialog. While it is busy, neither does.
- On close, focus goes back to the control that opened the dialog. If something else already took focus, it stays there.
- A dialog taller than the window scrolls inside itself.
- An open `Select` in a dialog takes Escape first: the list closes and the dialog stays.

### Contrast

- All text reaches 4.5:1 on its ground, in both themes. This includes red text on the menu's red focus tint.
- `contrast.test.ts` checks these pairs with the WCAG math in `token-values.ts`:
  - `--foreground` and `--muted-foreground` on `--background`, `--card`, `--popover`, `--muted`, and `--accent`.
  - `--primary-foreground` on `--primary`.
  - `--destructive` on `--background`, `--card`, `--popover`, and `--accent`, and on the focused red menu item: 10% `--destructive` over `--popover` in light, 20% in dark.
  - White on `--destructive-solid`.
  - `--ring` on `--background` and `--card` (the link hover).
- The focus ring (`--ring`) reaches 3:1 on `--background` and `--card`.
- Light red text is `#c10007`, not the stock `#e7000b`: the stock red is about 4.38:1 on the light fill. The solid red button is `#d0262f` with white text in both themes (about 5.2:1), because white on the dark stock red is about 2.9:1. Both are agent defaults ([decision](.openaflow/workflows/claude-pod/state/decisions.md#2026-12-21--shadcn-look-calm-black-the-blue-ring-and-the-auto-continue-switch-human-with-two-agent-defaults)).
- Before you add a color or raise a fill, add its pairs to `contrast.test.ts`. The test does not see a color that a class mixes, such as the tint of the urgent banner: check it in the page.

### Accepted misfits

- The tab bar has no line across its full width.
- The urgent banner's Open run shows a gray fill on hover.

## Spacing

- Use multiples of 4 px for gaps, padding, and margins; 2 px is allowed only for cell padding inside tight rows.
- Keep inside space at or below outside space: rows in a group sit closer than the groups do.
- In a padded box, make horizontal padding larger than vertical (about 12 px by 16 px). Line height already adds vertical air.
- Put status values in a fixed-width, left-aligned column, so their dots line up on one rail. The column holds the status only (dot and word), so it never wraps.
- The status dot comes first, in a fixed-width column, everywhere.
- Show attributes and figures (confidence, model, minutes, tokens) as tags or inline text after the title, never in the status column.

## Forms and errors

Decided on 2026-11-13 in the Add repo dialog ([choices](.openaflow/workflows/claude-pod/state/design-drafts/add-repo-error-choices.html)).

- Show each error in one place only. Never show the same error on the field and in a box.
- An error about one field goes directly under that field: red text (`--destructive`, 14 px) with the 16 px alert icon, and no box (the `FieldError` component). The field gets `aria-invalid="true"`, which gives the stock `Input` or `Textarea` its red border and red ring, and `aria-describedby` points at the error.
- Use the alert box (`AlertMessage`, or `AlertBox` for other content: a 1 px `--blocked` border, a light red tint, the alert icon) only for an error that is not about one field: the app failed, the server is out of reach, or the page must reload.
- Keep the submit button off only while the same input would fail again, such as a path that is already added. After an error where a retry can work, keep it on.
- A page or a dialog that asks for text keeps that text when a request fails, when a new Board arrives, and when another choice on it changes.
- A field for a text of one line that can get long is a `Textarea`. Enter submits it, Shift+Enter does nothing, and pasted lines become one line in the field, where the user sees it.
- Open a form with its field first. A picker button fills the field; it never submits by itself.
- Put a picker button, such as **Browse…**, on the same row as its field, at the right. On a narrow screen it may wrap under the field.
- In a form, a field and its label or error sit 8 px apart. Groups sit 16 px apart. The actions row sits at least 24 px below the last group, in every dialog too.
- Show facts in a dialog as a labelled list (muted label, mono value in `--foreground`) under an open Details disclosure (`Facts`), never as unlabelled lines.
- A dialog that removes something opens with focus on Cancel.
- **Remove repo** lists each old port claim that goes, with its run's name, under Details. When a run may still hold one, a line names that run and says that the repo stays in the sidebar. When the app can't read the repo's docs, the line says that instead. When only such claims list the repo, there is nothing to confirm: the title says that the repo can't be removed yet, and the one button is **Close**.
- After a failed delete, focus returns to Cancel.
- A run's name in a sentence has straight quotes, as in `Archive "Fix the clock"?`. A name is often a sentence of its own.
- Keep error text short and warm: a few plain words, no period at the end, and what you can do next ('Something went wrong. Please try again'). Put the exact cause in the console.
