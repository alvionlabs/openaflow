// The words the app types into a run's own live session, and which one a run gets now.

/** What the app may type: a reply to pod, or the run's `/pod:autopilot` command. */
export type SendWord = 'continue' | 'go' | 'autopilot'
