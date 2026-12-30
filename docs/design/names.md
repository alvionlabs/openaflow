# Names of the UI parts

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
