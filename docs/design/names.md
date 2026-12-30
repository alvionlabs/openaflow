# Names of the UI parts

Use these names in the UI, the docs, the code, and your replies. One word has one meaning. A name says what the part is, not how it looks. **Notes** is the file in `feature-details/` that says how the part looks and behaves.

| Name | What it is | Code | Notes |
|---|---|---|---|
| Runs list | The repos in the sidebar, with their runs under them | `RunsList` | `runs-and-pipeline.md` |
| Repo group | One repo in the sidebar: its repo row, then its runs | `RepoGroup` | `runs-and-pipeline.md` |
| Repo row | The fold chevron, the repo's name, its count of notes, the ⋯, and the + | `RepoGroup` | `runs-and-pipeline.md` |
| Repo menu | The ⋯ menu on a repo row | `RepoMenu` | `runs-and-pipeline.md` |
| Run page | The page of one run. Its flow is there from the first moment, with the Start card. Its Auto-continue switch comes with its plan | hash `#/<repoId>/<plan>`, or `#/<repoId>/run/<id>` while the run has no plan | `runs-and-pipeline.md` |
| Repo page | A repo's own page: the notes for the whole repo, and only a session that is in no run, or that got one while its terminal showed here | hash `#/<repoId>` | `runs-and-pipeline.md` |
| Sidebar run | One run in the sidebar: a status sign and the full name | `SidebarRun` | `runs-and-pipeline.md` |
| Temporary name | A run's name while it is still the first line of the user's text | `nameFrom: 'text'` | `runs-and-pipeline.md` |
| Status sign | A status as a shape: a run's in the sidebar, and the turning ring on a card that works | `StatusSign` | `runs-and-pipeline.md` |
| Sidebar handle | Resizes the sidebar | `SidebarHandle` | `runs-and-pipeline.md` |
| Archive | The page of the runs that ended, of all repos | hash `#archive`, one run at `#archive/<id>` | `saved-runs.md` |
| Archive link | The way to the Archive, at the bottom of the sidebar | `ArchiveLink` | `saved-runs.md` |
| Main column | Everything beside the sidebar | `MainColumn` | `runs-and-pipeline.md` |
| Run header | Title, progress, and actions of the open run. Also the status, on a page with no run flow | `RunHeader` | `runs-and-pipeline.md` |
| Progress strip | One segment for each slot, in the run header of a run with two slots or more | `ProgressStrip` | `runs-and-pipeline.md` |
| Auto-continue switch | Turns auto-continue on or off for a run | `AutoContinueSwitch` | `one-auto-continue-owner.md` |
| Header menu | The ⋯ menu in the run header | `HeaderMenu` | `app-shell.md` |
| Run flow | The diagram of a run: agent cards from left to right, joined by arrows | `RunFlow`, `CardDiagram` | `live-steps.md` |
| Run flow canvas | The framed box with a dot grid that shows the run flow. You pan and zoom it, and change nothing in it | `FlowCanvas` | `live-steps.md` |
| Zoom bar | The zoom level and the four view buttons, at the canvas's bottom left | `ZoomBar` | `live-steps.md` |
| Canvas handle | Resizes the run flow canvas | `CanvasHandle` | `live-steps.md` |
| Agent card | One agent or one act of the user in the run flow, such as Engineer or Merge | `FlowCard` | `live-steps.md` |
| Slot | One place on the path. It holds the cards that work side by side | `FlowSlot` | `live-steps.md` |
| Stack | The finished cards of a slot as one card with their number. The last to finish is on top | `slotParts` | `live-steps.md` |
| Shared background | The quiet fill behind the boxes of one slot | `backgrounds` | `live-steps.md` |
| Start card | The only card of a run whose work has not begun | key `start` | `live-steps.md` |
| Current card | The card where the run is: one that needs you or is blocked, else the first live one, else the next one | `currentCard` | `live-steps.md` |
| Side panel | The place beside the run flow for one thing at a time: a terminal, an agent's log, or the list of a stack | `FlowSplit`, `useSidePanel` | `live-steps.md` |
| Agent log | What an agent did, line by line, in the side panel | `AgentLog` | `live-steps.md` |
| Agent list | The finished agents of a stack, in the side panel | `AgentList` | `live-steps.md` |
| Status word | The run's dot and word, on the run flow | `Status` in `FlowCanvas` and `RunFlow` | `live-steps.md` |
| Flow border | The color of the folded flow's line, from the run's state | `flowTone`, `FlowTone` | `live-steps.md` |
| Edge | A connection between two nodes, in the run flow or on the wave board | `CanvasEdge`, `DrawnEdge` | `live-steps.md` |
| Back arrow | The arrow under the cards, for work that goes back | `FlowBack` | `live-steps.md` |
| Flow summary | The one line that replaces the run flow in a narrow main column | `FlowSummary`, `cardSummary` | `live-steps.md` |
| Next step card | What the run needs from you now. Not a card of the run flow | `NextStepCard` | `actions.md` |
| Next step button | Moves a stopped run on: **Continue**, **Go**, **Resume autopilot**, or **Resume** | `NextStepButton` | `actions.md` |
| Stop bar | What takes the place of a terminal whose session ended: which work it was, whether it is finished, **Resume**, and **Archive** | `StopBarPanel` | `resume.md` |
| Session list | Picks the session that the Terminal tab of a repo page shows | `SessionPicker` | `resume.md` |
| Send trouble card | The Next step card after the app typed a word and Claude did not receive exactly that word | tier `trouble` | `actions.md` |
| New session page | Where work starts: the repo, the text, and a skill if the user wants one | `NewSessionPage` | `hosted-sessions.md` |
| Skill buttons | The small round buttons under "Use a skill" on the New session page. None is picked at first: the text then starts a talk | `ToggleGroup`, `ToggleGroupButton` | `hosted-sessions.md` |
| Wave board | The slices of a sprint and their dependencies. `WaveBoardView` is its data | `WaveBoard` | `wave-board.md` |
| Wave column | The slices of one wave | `WaveColumn` (type) | `wave-board.md` |
| Slice card | One node of the wave board. `SliceCardView` is its data | `SliceCard` | `wave-board.md` |
| Critical edge | An edge on the longest chain of slices | `critical` | `wave-board.md` |
| Engineer view | Details and live timeline of one engineer | `EngineerView` | `engineer-view.md` |
| File viewer | Shows one file in the whole window | `ViewerScreen` | `file-viewer.md` |
| Inline panel | A panel that opens in the page, not in a dialog | `InlinePanel`, `InlinePanelActions` | `DESIGN.md` |
| Stack layers | The empty edges behind a card that stands for several. The urgent banner steps them 8 px, the run flow 6 px | `StackLayers` | `DESIGN.md` |
| Dialog | A box over the page | `AppDialog` | `DESIGN.md` |
| Confirm dialog | A yes-or-no dialog | `ConfirmDialog` | `DESIGN.md` |
| Archive message | The short message in the corner after Archive by hand | `ArchiveMessage` | `saved-runs.md` |
| Alert message | An error that is not about one field | `AlertMessage` | `DESIGN.md` |
