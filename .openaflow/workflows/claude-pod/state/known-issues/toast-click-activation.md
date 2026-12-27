# The real toast-click test fails when a dev `Electron.lnk` is left over

Severity: low
Status: fixed · found 2026-12-10 · task toast-click · second cause fixed 2026-12-27 · task real-test-fixes

**Who it affects:** developers who run `pnpm test:electron real-toast` on Windows. App users are not affected.

**What you see:** "a toast click from the notification center › opens the window on the run, also with the toast long gone" fails at `real-toast.test.ts:158` with `expected 1 to be +0`. The activation client exits with 1.

**How to reproduce:**
1. On Windows, make sure `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Electron.lnk` exists with a toast activator CLSID. Any earlier unpackaged Electron run that made a `Notification` call leaves one, such as an earlier `real-toast` run from another checkout.
2. Run `pnpm build`, then `pnpm test:electron real-toast`.
3. The test fails with `expected 1 to be +0`. Remove `Electron.lnk` and run it again: it passes.

**Cause:** confirmed by a run. In the client, exit 1 means only that `CoCreateInstance` failed. With the HRESULT printed, it is `0x80040154` (`REGDB_E_CLASSNOTREG`): no class is registered for that CLSID.

- The probe saved `app.toastActivatorCLSID` once, at `whenReady`. At that time it is a random CLSID, here `{C72CB88C-…}`.
- After `Notification.isSupported()`, Electron finds the existing `Electron.lnk`. It keeps that shortcut's CLSID, here `{84AD88DD-…}`, and registers COM only for it. Three seconds later, `app.toastActivatorCLSID` reads `{84AD88DD-…}`, and `HKCU\Software\Classes\CLSID\{84AD88DD-…}\LocalServer32` names this checkout's `electron.exe`. The random CLSID has no key.
- So the test called a CLSID that nothing registered. With no `Electron.lnk`, Electron stamps its random CLSID on a new shortcut, so the early value is correct and the test passes.

The installed app is not the cause. It calls `setToastActivatorCLSID` with its own shortcut's CLSID before the first `Notification` call, so its CLSID never changes after the start. The test fails the same way with the app installed or uninstalled.

**History:** the code and Electron 45.2.1 are the same since the test was added (`e1b4f8b`, `2add3e6`, 2026-11-04). At `2add3e6` the test fails on this machine with the same `0x80040154`. The queue records a pass on 2026-11-28. So the machine state changed, not the code: a left-over `Electron.lnk` came later. The test keeps an `Electron.lnk` that it did not make, so after one is there, every run sees it. CI never ran `real-toast`.

**Fix:** the probe saves `app.toastActivatorCLSID` again when it changes. The test starts the probe twice, so the click always goes to a start that finds an earlier start's `Electron.lnk`, also on a clean CI runner. Each time, it waits until the saved CLSID has a `LocalServer32` key that names this run's `electron.exe`, and only then clicks. It also puts back what it changed: an `Electron.lnk` or a CLSID key that was there before the run gets its old bytes or value, and one that the run made is removed.

**Follow-up (task-dev-app-id, 2026-12-13):** a dev `Electron.lnk` had the installed app's AppID, so it could also take the installed app's toast clicks. An unpackaged run now uses `com.alvionlabs.openaflow.dev`, and the test checks the shortcut's ID. See [toasts.md](../feature-details/toasts.md).

**Evidence:**
- Before the fix, with `Electron.lnk` present: `CLIENT hr=0x80040154`, and the test fails at line 158. The probe's status 3 s after ready: `"clsid":"{C72CB88C-5829-478B-BCEA-41CD187B8A21}"`, `"later":{"clsid":"{84AD88DD-C3CF-488D-9F49-B20D43749B3E}","shortcut":"{84AD88DD-C3CF-488D-9F49-B20D43749B3E}"}`.
- Before the fix, with `Electron.lnk` moved away: `Tests 1 passed (1)`.
- The new test with the old probe, `Electron.lnk` present: `timed out waiting for the activator: a CLSID whose LocalServer32 names this run's electron.exe`, with `"clsid":"{048E2ECB-…}"` and `…\{048E2ECB-…}\LocalServer32: missing`.
- After the fix, with the same `Electron.lnk` present: `Tests 2 passed (2)`. The shortcut's bytes and its CLSID key's value are the same before and after the run.

**Recurred (plan shadcn-look, 2026-12-21):** "a toast click from the notification center › opens the window on the run, also with the toast long gone" fails again on this machine, now with `Error: timed out waiting for the run from the toast` after about 21 s. The other 3 tests in the file pass. It fails the same way on `origin/pod-staging` at `c1af6cea`, before plan `shadcn-look`, so the plan did not cause it. The next entry has a cause and the fix.

**Second cause (task-real-test-fixes, 2026-12-27):** an OpenAFlow Dev that is open on the machine gets the click.

- The probe takes the CLSID of the `Electron.lnk` that is there. An open Dev app can have registered the same CLSID from the same shortcut. Windows then gives the click to that app. The probe never hears it, and the Dev app's window can jump to a run.
- **How to reproduce:** open OpenAFlow Dev, and let it send one toast. Then run the old `pnpm test:electron real-toast`. It fails with `timed out waiting for the run from the toast`, and the probe's status has `"hashes":[]`. With `Electron.lnk` moved away, the test passes, also with the Dev app open.
- **Fix (test only):** the test reads the bytes of `Electron.lnk` and removes it before the first start. The first start then makes its own shortcut, with a CLSID that no other app has. The second start finds that shortcut and takes its CLSID, as before. The test fails before any click if the first start has a CLSID from before the run. At the end, also after a failure, the test puts the old bytes back. Each wait and each command has a limit, and all of them fit inside the test's own limit. A test that Vitest times out never runs its cleanup. The cleanup ends each probe that still runs, and waits until it is gone, before it puts the shortcut back. It removes the run's own CLSID key before it ends a probe. Without that, a click that a hung probe never answered stays in Windows, and Windows starts a stray `electron.exe -Embedding` for it when the probe ends, also with the click client gone.
- **Watch out:** the bytes are only in memory. If you kill the test run, `Electron.lnk` can be missing, or can be the one the run made. Electron makes the shortcut again at the next `Notification` call of an unpackaged run.
