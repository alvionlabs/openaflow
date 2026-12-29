# Many watchers at once can hit Linux's inotify limit

_Found: 2026-12-28 · sprint run-end, wave 2 fix. Outcome: accepted, waits for the human (the limit is a setting of the machine)._

**Applies to:** real desktop tests in several groups at once on Linux

**Symptom:** a real test fails with `EMFILE`, or times out waiting for a file change, such as `timed out waiting for the session hooked`. It hit 1 of 4 runs of the four groups, while 71 of the 128 instances were in use before the run.

**Cause:** Linux allows each user a number of inotify instances (`fs.inotify.max_user_instances`, 128 on Fedora). Each app under test takes some, beside the user's own programs.

**What to do:** look for `EMFILE` in the log. If it is there, stop the servers and apps that you started, and run that group again. No agent changes the limit: it needs `sudo`.
