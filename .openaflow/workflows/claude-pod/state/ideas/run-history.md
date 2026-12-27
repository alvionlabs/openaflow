# Idea: A history of your runs

Status: parked

> **Review with the human before you build this.** The human, 2026-12-26: "I don't have clear vision about this yet", and asked to review it again when we work on this feature. The picks below are first ideas, not decisions. Before any plan or code, show the draft again and ask for new picks, best with real runs in it.

## The idea
A finished run leaves the sidebar. A history shows what it built, how long it worked and waited for you, how many tokens it used, where and why it stopped, and which instructions it used.

The draft is drawn in [run-history-choices.html](../design-drafts/run-history-choices.html). First ideas:
- **Place:** a page of its own, with a **History** link in the sidebar. The other option: a "Finished" group in the sidebar.
- **List:** a table with the result, PRs, time worked, time waited, tokens, and stops. Other options: cards; a list by day.
- **A finished run:** the same run screen, with the numbers in place of the Next step card, and a **What happened** tab. The other option: a short report without the flow.
- **Instructions:** one line on the finished run, such as "pod 0.26.22 with your changes from Dec 24", with **See changes**.

**Left out for now:** a comparison of runs by instructions. Every small edit makes a new group, one run can use two versions, and runs differ in size. The data is saved, so it can come later.

## Why it's on hold
It needs the run database ([PR #270](https://github.com/alvionlabs/openaflow/pull/270)), and the human has to review the draft first. It can take in the idea [past-plan-files](past-plan-files.md).

## What would make it worth building
The database holds several real runs, and the human has reviewed the draft.
