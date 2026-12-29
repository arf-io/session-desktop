# Modifications maintained in Session, but Better

This is the complete list of how Session, but Better differs from upstream
[session-foundation/session-desktop](https://github.com/session-foundation/session-desktop) `dev`.
Anything not listed here is upstream's code, unchanged.

**Keep this file current.** Every path that differs from upstream must be named in this document. When you change a feature,
update its section (behaviour, files, compatibility, verification, limits) in the same PR.

Base at the time of writing: upstream v1.19.2 (`8ab0e66a1`). The records dated before December 2026
were made on 1.18.5 and have not been repeated on this base.

---

## Compatibility contract

Session, but Better talks to the same Session network as upstream, with the same protocol, the
same database layout. An unmodified upstream Session client can message and
call a Session, but Better client and see nothing unusual.

- **No protobuf, message, swarm, onion-request or database-schema changes.** `protos/` and the
  SQL migrations are untouched.
- **One additive wire field.** During a call, the WebRTC data-channel status message
  (`{"video": …}`) gains an optional `"screenShare": true|false`. Upstream clients ignore unknown
  JSON fields, so they still see an ordinary video stream. See §1.
- **Its own data directory and identity.** It never opens the folder of upstream Session. See §2a.

---

## 1. Fullscreen calls and screen sharing (`full-screen-chat`)

Origin: ARF's calling work, first offered upstream as PR #2015 and then PR #2065. Both are
closed, so the feature is maintained here on `full-screen-chat`, which merges upstream like
every other branch.

### Behaviour

- **Real fullscreen.** A one-to-one call can be put on the whole display, not just the app window.
  The renderer calls `requestFullscreen()` and keeps Redux in step with `fullscreenchange`, so
  Escape, the OS control and other exits can't leave the app thinking it is still fullscreen.
  An "Exit Full Screen (Esc)" pill stays inside the overlay.
- **The window size Session remembers is not changed by a call.** Page-initiated (HTML) fullscreen
  is not persisted, so quitting during a fullscreen call doesn't make Session reopen fullscreen.
- **Share a window or a screen** from Session's own picker (Electron has none), built on
  `desktopCapturer` and `setDisplayMediaRequestHandler`. The shared track replaces the camera on
  the existing WebRTC video sender (`replaceTrack`). No second m-line is added and no renegotiation
  happens, which keeps calls with unmodified clients working. When sharing stops (in Session or
  from the OS "Stop sharing" control), the previous camera is restored. If there was none, the
  peer gets black video.
- **Fullscreen and sharing work together.** The old "any click exits fullscreen" handler is gone,
  and so is "exit fullscreen when the peer's video mutes".
- **macOS:** the first share triggers the Screen Recording permission prompt. If macOS refuses to
  list sources, the picker links to the right System Settings pane.
- **Wayland (GNOME, KDE): the desktop portal picks.** On Linux, when `XDG_SESSION_TYPE` starts
  with `wayland` and `WAYLAND_DISPLAY` is set (the same test WebRTC uses to capture through
  xdg-desktop-portal), `desktopCapturer.getSources()` opens the portal's own dialog and returns
  only the chosen source. Main detects this and tells the renderer (`get-screen-share-mode`).
  In this mode the share button skips Session's picker and calls `getDisplayMedia()` directly. The
  display-media handler asks the portal once (no thumbnails) and grants its source. If the portal
  returns nothing or is cancelled, the share is declined quietly. The frame, user-gesture, audio and
  `mediaPermissions` checks still apply, and the listing and selection IPC refuse, so nothing else
  opens the portal. X11, Windows and macOS keep Session's picker.
- **The camera button during a share.** A share holds the call's only video sender, so no camera
  is live while it runs. The camera button shows the camera that comes back when the share ends.
  Sharing with the camera off therefore shows "off". Pressing the camera button or picking a camera
  from its menu during a share only changes that camera; the share keeps running, and the chosen
  camera starts when the share stops. The local preview keeps showing the shared screen.
- **Declined shares are explained.** If main declines a share the user did not cancel (selection
  older than 5 s or cleared by a navigation, no user gesture, calls permission or macOS Screen
  Recording access withdrawn, a source no longer on offer), it records why
  (`take-screen-share-refusal`), and the renderer shows a toast using existing strings. A cancel
  in the desktop portal records nothing and stays silent.
- **Outgoing share capped at 1920×1080 and 30 fps.** Unmodified peers, often phones, receive the
  share as ordinary camera video. After `getDisplayMedia()` the track gets upper bounds only
  (`width ≤ 1920`, `height ≤ 1080`, `frameRate ≤ 30`), so Chromium scales it down and keeps the
  aspect ratio. If they can't be applied, the share runs uncapped. `contentHint` stays `detail`.
- **One share at a time.** The share button is disabled while a share is starting, so reopening
  the picker can't clear the first share's selection.
- `display-capture` is granted only under the same setting calls already require
  (`mediaPermissions`).

### Files

| File                                                        | Change                                                                                         |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `ts/components/calling/CallButtons.tsx`                     | fullscreen and share buttons, labelled, always shown in a call; portal mode; pending disable   |
| `ts/components/calling/CallInFullScreenContainer.tsx`       | real fullscreen, exit pill, fit-to-frame for shared screens, preview while sharing             |
| `ts/components/calling/DraggableCallContainer.tsx`          | no exit-fullscreen side effects                                                                |
| `ts/components/calling/InConversationCallContainer.tsx`     | as above; preview while sharing                                                                |
| `ts/components/calling/ScreenSharePicker.tsx`               | **new**: the source picker                                                                     |
| `ts/components/icon/DropDownAndToggleButton.tsx`            | test id passthrough                                                                            |
| `ts/components/icon/lucide.ts`                              | MINIMIZE, SCREEN_SHARE, SCREEN_SHARE_OFF glyphs                                                |
| `ts/hooks/useVideoEventListener.ts`                         | fixes a listener that dropped every update on first render                                     |
| `ts/mains/main_node.ts`                                     | display-media handler and IPC (via `ts/node/screenShare.ts`); no persisting of HTML fullscreen |
| `ts/node/permissions.ts`                                    | `display-capture` gated on `mediaPermissions`; handler exported for its test                   |
| `ts/node/screenShare.ts`                                    | **new**: source listing, one-shot grant, Wayland portal mode, refusal reasons                  |
| `ts/react.d.ts`                                             | test ids                                                                                       |
| `ts/session/utils/calling/CallManager.ts`                   | share via `replaceTrack`, camera restore, `screenShare` status field, `splice` bug fix         |
| `ts/session/utils/calling/ScreenShare.ts`                   | **new**: status payload, camera-button rule, refusal toasts, outgoing cap                      |
| `ts/session/utils/calling/Silence.ts`                       | no throw when a call has no audio device                                                       |
| `ts/util/screenShare.ts`                                    | **new**: renderer IPC wrapper, share mode and refusal types                                    |
| `ts/test/components/ScreenShareButton_test.tsx`             | **new** tests                                                                                  |
| `ts/test/session/unit/calling/call_duck_test.ts`            | **new** tests                                                                                  |
| `ts/test/session/unit/calling/call_video_listeners_test.ts` | **new** tests                                                                                  |
| `ts/test/session/unit/calling/permissions_test.ts`          | **new** tests                                                                                  |
| `ts/test/session/unit/calling/screen_share_picker_test.ts`  | **new** tests                                                                                  |
| `ts/test/session/unit/calling/screen_share_state_test.ts`   | **new** tests                                                                                  |

### Compatibility

- The `screenShare` field is the only wire addition. It is additive, and a receiver that doesn't
  know it still renders the share as ordinary video. **The sync agent must not remove it** when
  resolving conflicts. The status message has exactly the keys `video` and `screenShare` (plus
  upstream's separate `hangup` message); still one video track, no renegotiation. The portal
  mode, camera rule, refusal toasts and cap are all local and add nothing to the wire.
- Strings use existing localized keys (`session-localization` is upstream's and unchanged).

### Verified

- Unit tests: 69 new, plus upstream's suite (`pnpm test`). What they cover, and what they
  don't:
  - **Main process (`ts/node/screenShare.ts`), every platform path, with a stubbed
    `desktopCapturer`:** Session's picker (grant once, unknown source, 5 s expiry, late listing,
    macOS access prompt, restricted access). Navigation clears the selection. Audio, no-video,
    wrong-frame, wrong-page and no-gesture requests are declined. Wayland detection. In portal
    mode: grant of `sources[0]` with one `getSources` call and no thumbnails, `null` on empty, on
    throw and after the page went away, and no listing or selection. Every refusal reason, the
    read-once rule, and a quiet portal cancel.
  - **`display-capture` permission:** granted only when `mediaPermissions` is on.
  - **Decision functions CallManager calls (`ScreenShare.ts`):** the status payload keys, the
    remote `screenShare` reading (an unmodified client's status means not sharing; a hangup leaves
    it alone), the camera-button rule, refusal messages and toasts, and the cap constraints on a
    stubbed track.
  - **Share button (rendered):** a portal-mode click starts the share without Session's picker;
    otherwise the picker opens; the button is disabled while a share is pending.
  - **Not covered by unit tests:** CallManager's data-channel and `replaceTrack` wiring itself
    (it needs a real `RTCPeerConnection`, which jsdom lacks). In particular, that a camera chosen
    during a share leaves the share running is only covered through its decision function.
- **Cap, 2026-11-26** (macOS, Electron 40.0.0 / Chromium 144, a scratch Electron script): the same
  constraints on a real `getDisplayMedia()` capture of a 1920×1200 display gave 1728×1080 at 30 fps.
  On canvas tracks, 5120×2880 gave 1920×1080, 1868×1198 gave 1684×1080 and 1200×2400 gave
  540×1080, all at 30 fps instead of 60.
- Recorded during the original review: two local WebRTC peers in Electron 40, with the receiver showing a
  synthetic shared window, then the prior camera; camera-off returns to black; cancelling keeps
  the call; a late capture after hang-up is discarded; packaged arm64 macOS app launched.
- **On this branch, 2026-11-25** (macOS, Electron 40, the dev build of `session-but-better`): a
  real call between two throwaway accounts over the Session network, each running as its own
  account process (§2).

  - Build, 1071 unit tests and lint are green.
  - Both ends showed the fullscreen and share buttons.
  - Fullscreen covered the whole 1920×1200 display, with the exit pill.
  - Opened from inside fullscreen, the picker stayed in fullscreen and listed real sources.
  - Sharing a window delivered live 1868×1198 video to the other account, while the sharer stayed
    fullscreen.
  - Stopping the share restored the prior camera-off video.
  - Esc left fullscreen and kept the call.
  - Hang-up ended the call on both sides.

- **Packaged builds, macOS and Linux, 2026-11-26** (`1.18.5-better.1`: a macOS arm64 zip and a
  Linux x86_64 AppImage, each on its own throwaway profile): a real call between a Mac account and
  an Arch Linux account in a GNOME 51 Wayland session (native Wayland, PipeWire,
  xdg-desktop-portal-gnome).
  - Messages went both ways, the call connected, and both sides entered fullscreen.
  - **Wayland portal mode:** on Linux our picker did not appear. GNOME's own share dialog chose
    the source, and the Share button stayed disabled until the share ran.
  - **Cap:** the Mac received the Linux screen at 1728x1080, the 1080-line cap with the display's
    aspect kept.
  - **Stopping:** after "Stop sharing" the Mac was back on the black camera-off video.
  - **Found and fixed:** in fullscreen, the fullscreen and share buttons drew a black icon on no
    background, so they were invisible on the black call view. They now share upstream's
    fullscreen button background. GNOME also takes the window out of fullscreen while its share
    dialog is open.
  - **Not exercised here:** sharing from macOS (the test build had no Screen Recording grant),
    Windows, and X11.

### Known limits

- "Quit while in a fullscreen call, then reopen" (the window-config guard) was not
  re-tested on this branch; it was covered in the original review only.
- A share between two physical devices with a real OS-picked window on the current revision is a
  manual check that hasn't been repeated here.
- **Wayland and Windows have not been run on real machines.** Wayland portal mode is covered by
  unit tests with a stubbed `desktopCapturer` only. That the portal's `sources[0]` is accepted by
  `getDisplayMedia()` without a second portal dialog, and how a portal cancel surfaces in Electron
  40, follow Electron's documented pattern but are unverified. On Windows, Session's picker path
  is shared with macOS and X11 but has never been run there.
- The camera-button rule, refusal toasts, cap and pending-disable have not been exercised in a
  real call yet, and the built app was not launched on this revision; only the cap was measured,
  in a scratch script.
- If the calls permission is switched off mid-call, Chromium may refuse `display-capture` before
  Session's handler runs. That records no reason, so the refusal is silent.
- A camera chosen while a share is still starting (picker or portal open) cancels that share. The
  latest choice wins, as before.
- Calls are one-to-one, as upstream. Group calls are on the backlog.

---

## 2. Multiple live accounts (`multi-account`)

Origin: the account half of closed PR #2015, ported onto current upstream. Design and the
original verification record: [`docs/TDD-multi-account.md`](TDD-multi-account.md).

### Behaviour

- Each account has **its own data directory and its own process**: database, keys, settings,
  attachments, poller and notifications. Every account is live at once, not just the one on screen.
- **Accounts switcher:** a people icon in the left action bar (`data-testid="accounts-section"`)
  lists accounts with display name and truncated Account ID, marks "This window", and offers
  rename (inline), a "Background" toggle, "Remove from this list" and "Add account".
- **Switching is launching.** Electron's single-instance lock is per data directory, so launching
  an account that is already running hands its arguments to that process, which focuses its
  window, and exits.
- Accounts marked **Background** are started, staggered by 1.5 s, by whichever instance the user
  launched. They run with a hidden window and a tray icon; closing their window hides it on every
  platform, and a password-protected one waits, locked, without showing its password window until
  it is asked for. Once there are several accounts, each tray icon is labelled with its account.
- **Restarting keeps the account.** `app.relaunch()` pins `--profile=<this account>`. The updater's
  relaunch can't take arguments, so each account process also carries `SESSION_PROFILE=<its id>` in
  its environment (inherited by the AppImage and NSIS updaters), and the registry's last-used
  account is set to this one when an update starts installing (for Squirrel.Mac).
- **The first account has our own directory**, `session-but-better`. See §2a.
- **Removing an account never deletes its data.** The directory is kept and its path is shown. An
  account that is still running can't be removed.
- Registry: `<appData>/session-but-better-accounts[-<profile>].json`. It is read from disk on every access and
  changed only under a cross-process lock, so processes can't erase each other's changes. A
  registry that can't be parsed is kept as `.corrupt-<timestamp>` and rebuilt from the account
  directories on disk; it is never replaced by an empty default. Failed changes are shown in the
  switcher.

### Files

| File                                                       | Change                                                                                                                                                                                            |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ts/node/config/profiles.ts`                               | **new**: account registry (locked writes, corrupt-file recovery), account-to-directory mapping, selection (`--profile=`, `SESSION_PROFILE`, last used), running-account record                    |
| `ts/node/config/account_process.ts`                        | **new**: launching, relaunch arguments, hide-or-quit decision, background reveal, tray label, account IPC                                                                                         |
| `ts/node/tray_icon.ts`                                     | optional account label in the tray tooltip and menu                                                                                                                                               |
| `ts/node/config/user_config.ts`                            | sets `userData` from the selected account                                                                                                                                                         |
| `ts/mains/main_node.ts`                                    | calls into `account_process.ts`: account IPC, background launch, relaunch pinning, hide-on-close, tray label; a failed single-instance lock always exits (it used to be exempt for dev instances) |
| `ts/mains/main_renderer.tsx`                               | reports the signed-in identity so the switcher can label accounts                                                                                                                                 |
| `ts/util/accounts.ts`                                      | **new**: renderer IPC wrappers, identity reporting                                                                                                                                                |
| `ts/components/dialog/AccountSwitcherModal.tsx`            | **new**: the switcher                                                                                                                                                                             |
| `ts/components/dialog/ModalContainer.tsx`                  | mounts the switcher                                                                                                                                                                               |
| `ts/components/leftpane/ActionsPanel.tsx`                  | Accounts button                                                                                                                                                                                   |
| `ts/state/ducks/modalDialog.tsx`                           | `accountSwitcherModal` state                                                                                                                                                                      |
| `ts/state/selectors/modal.ts`                              | `useAccountSwitcherModal`                                                                                                                                                                         |
| `ts/react.d.ts`                                            | `accounts-section` test id                                                                                                                                                                        |
| `ts/test/session/unit/accounts/profiles_test.ts`           | **new**: 17 registry tests                                                                                                                                                                        |
| `ts/test/session/unit/accounts/registry_processes_test.ts` | **new**: 3 tests across forked processes                                                                                                                                                          |
| `ts/test/session/unit/accounts/registry_child.ts`          | **new**: the process those tests fork (not a spec)                                                                                                                                                |
| `ts/test/session/unit/accounts/account_process_test.ts`    | **new**: 14 launch, relaunch and window tests                                                                                                                                                     |
| `docs/TDD-multi-account.md`                                | **new**: design and verification record                                                                                                                                                           |

### Compatibility

- Nothing leaves the machine: no protocol or network changes. Each account is an ordinary Session
  account.
- Upstream's `NODE_APP_INSTANCE` dev instances keep working, each with its own independent set of
  accounts.

### Verified

- 34 unit tests (2026-11-26; suite 1079 passing, build and lint green):
  - the first account has our own directory (packaged and dev);
  - every account is isolated;
  - selection order (`--profile=`, `SESSION_PROFILE`, last used);
  - this process's identity never changes;
  - auto-labels are replaced only until the user renames;
  - removing keeps data, and a running account can't be removed;
  - 4 forked processes adding at once lose nothing (before the fix, 62 of 100 were lost);
  - a writer killed while holding the lock doesn't block the next one;
  - an empty, torn or unparseable registry is kept aside and rebuilt from the account directories,
    and an unreadable one is never written over;
  - a failed write is reported, not hidden;
  - account ids can't reach outside appData;
  - launch arguments, AppImage, spawn failure, relaunch and updater pinning, hide-or-quit and
    background reveal.
- In the running app, 2026-11-26 (macOS, dev build, throwaway home): adding an account spawned it
  without the parent's debug port; a running account couldn't be removed; unknown and `../x` ids
  were refused; a restart after another account became last-used came back with
  `--profile=default`; a missing executable was reported as `ENOENT` with the main process still
  up; pid records were removed on quit.
- In the running app, 2026-11-25 (macOS, Electron 40, throwaway profile):
  - the switcher lists accounts with real name and Account ID;
  - inline rename works;
  - "Add account" started a second process on its own directory;
  - relaunching a running account logged `already running` and exited 0, leaving one process per
    account.
- The original record (V1–V8, 2026-09-20) is in the TDD, including message delivery to a hidden
  account.

- **Packaged AppImage on Arch Linux / GNOME Wayland, 2026-11-26** (throwaway `XDG_CONFIG_HOME`):
  - "Add account" started a second live process through the AppImage file itself (`$APPIMAGE`),
    with its own data directory, and recorded it in the registry.
  - Launching that account again handed over to the running one and exited, leaving one process.
  - A launch without `--profile` opened the most recently used account and started the others in
    the background, as designed.
  - **Found and fixed:** upstream's AppImage launcher passes an empty argument on every start.
    Copied into sibling launches and relaunches, these piled up, one more per launch; they are
    now dropped.

### Known limits

- Not yet exercised in a **packaged** build, or on Windows or Linux. The 2026-11-26 fixes to
  hide-on-close, tray labels, background password windows, the updater relaunch and AppImage
  launches are unit tested but haven't been run in the app.
- On macOS the updater's relaunch comes back as the last-used account, which is set to the updating
  account just before; another account becoming last-used in that moment would win. That the NSIS
  installer passes its environment to the app it starts is unverified.
- N accounts means N processes and N windows; memory scales with them.
- No unified inbox: that needs per-account singletons inside one process, which would be a core
  rewrite.
- Switcher strings are English only (`TODO(l10n)`), because the strings repository is upstream's.

### Fixes made while porting

- Rename used `window.prompt()`, which Electron doesn't implement. It is now an inline field.
- Pressing Enter in that field closed the switcher, because focus moved to the close button. Fixed.
- Rows now show the account's label, so a rename is visible.

---

## 2a. Own folder and identity

Why: see [`docs/TDD-multi-account.md`](TDD-multi-account.md) §0.

### Behaviour

- Own name, app id, executable, package names, Windows notification id, keychain entry, data folder,
  registry of accounts and start-up shortcut. Name, folder and app id are in `ts/shared/identity.ts`
  and `package.json`; a test compares everything that repeats them.
- The data folder is checked before anything is written. When it may not be opened, a window says why
  and the program ends.
- At the first start a window names the folders of Session and of 1.18.5-better.1 that were found, and
  offers to copy them. Before the yes only the names of the folders are read, and the copy only reads.
- The Windows uninstaller removes no data. Upstream's setting removes `%APPDATA%\<name>`, which under
  the old name was Session's own folder.
- **Files of messages that were never sent are kept.** At every start upstream deletes the attachments that
  no message names, and finds those messages by a mark that is only set when the files are uploaded. A
  message that failed before that, without a network, lost its picture at the next start. `sql.ts` now
  also reads the messages that have no mark yet, and sets the mark when a message is saved, so that
  Session keeps the files too if it ever opens the database. Test: `unsent_attachments_test.ts`.
- **Nothing is written through a link.** The program does not start when `config.json`, `ephemeral.json`,
  `sql` or `attachments.noindex` in its folder is a link, or a database file has a second name elsewhere:
  a start removes attachments, and "Clear Device" removes everything, wherever that leads. The offer to
  copy does not come when the folder for copying is a link.
- **The window for a database error speaks of our messages only.** Upstream's text says to reinstall
  Session, which can destroy the key to Session's own messages after 1.18.5-better.1 was used.
- **Windows: the program is not installed where the messages are.** An update and the uninstaller remove
  the program's folder. `build/installer.nsh` refuses `%APPDATA%`, everything in it and around it, in the
  window and in a silent installation. Not yet seen on a real Windows.
- **A failed app password is told.** Upstream's page took the text of the error for the new hash, stored
  it and said that the password was set (`preload.js`, `main_node.ts`). Test: `set_password_answer_test.ts`.
- **No updates.** There is no update channel of our own, and upstream's updater asks Session's file
  server. The updater is off, that server is not asked, the package holds no update address, and the
  settings page says so where the switch would be.
- Texts of `ts/localization` still say "Session" where they speak of the network and the account.

### Files

| File                                                                                                                                                                                                                 | Change                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `package.json`                                                                                                                                                                                                       | name, app id, entry file, maintainer, `publish: null`, no removal of data          |
| `ts/shared/identity.ts`                                                                                                                                                                                              | **new**: name, folder, app id, whether there is an update channel                  |
| `ts/mains/start.ts`                                                                                                                                                                                                  | **new**: checks the folder, then loads `main_node`                                 |
| `ts/node/config/start_check.ts`                                                                                                                                                                                      | **new**: the check at the start, foreign folders, the note of the version          |
| `ts/node/config/earlier_accounts.ts`                                                                                                                                                                                 | **new**: finds and explains the earlier accounts                                   |
| `ts/node/config/shared_session.ts`, `ts/node/config/keychain_entry.ts`, `ts/mains/shared_start.ts`, `ts/mains/shared_menu.ts`, `ts/mains/refuse.ts`, `ts/node/config/sessions_folder.ts`                             | **new**: the shared mode, off by default: decides, starts, asks, refuses (TDD 0.2) |
| `ts/node/config/folder_check.ts`                                                                                                                                                                                     | **new**: whether a data folder may be opened; only reads                           |
| `ts/node/config/profiles.ts`, `ts/node/config/user_config.ts`                                                                                                                                                        | our folder and registry; one place decides the folder                              |
| `ts/mains/main_node.ts`                                                                                                                                                                                              | app id; notes the version once the lock is held                                    |
| `build/installer.nsh`, `build/launcher-script.sh`, `build/afterPackHook.js`                                                                                                                                          | names taken from the package                                                       |
| `background.html`, `ts/node/menu.ts`, `ts/node/tray_icon.ts`, `ts/util/notifications.ts`, `ts/util/releasedFeatures.ts`                                                                                              | our name                                                                           |
| `ts/updater/index.ts`, `ts/updater/updater.ts`, `ts/hooks/useFetchLatestReleaseFromFileServer.ts`                                                                                                                    | off without a channel                                                              |
| `ts/components/dialog/user-settings/pages/PreferencesSettingsPage.tsx`                                                                                                                                               | says that there are no updates                                                     |
| `ts/components/AboutView.tsx`, `ts/components/dialog/user-settings/pages/DefaultSettingsPage.tsx`, `ts/components/dialog/debug/components.tsx`, `ts/shared/release_notes.ts`                                         | release notes of the right edition                                                 |
| `ts/node/database_startup_error.ts`, `ts/components/SessionPasswordPrompt.tsx`, `ts/components/dialog/DeleteAccountModal.tsx`                                                                                        | say whose messages are meant                                                       |
| `ts/test/session/unit/identity/startup_error_test.ts`, `ts/test/session/unit/identity/identity_test.ts`, `ts/test/session/unit/identity/start_check_test.ts`, `ts/test/session/unit/identity/locked_session_test.ts` | **new** tests                                                                      |

### The copy of earlier accounts

| File                                                                              | Change                                                                           |
| --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `ts/mains/copy_start.ts`, `copy_window.html`, `copy_window_preload.js`            | **new**: the offer at the first start, and the small window for the app password |
| `ts/node/config/copy_earlier_accounts.ts`                                         | **new**: the copy itself; it only reads the old folders                          |
| `ts/node/config/locked_key.ts`                                                    | **new**: the key that Session has locked, for the copy; keeps the files with it  |
| `ts/mains/sessions_name.ts`                                                       | **new**: the name under which the keychain finds Session's entry                 |
| `ts/test/session/unit/identity/old_edition_test.ts`                               | **new** test: Session, 1.18.5-better.1, Session; and the rescue                  |
| `ts/node/copied_database.ts`                                                      | **new**: whether a key opens a copy, and whether we know its layout              |
| `ts/node/config/empty_account.ts`                                                 | **new**: whether a folder of ours holds an account yet                           |
| `ts/node/sql_channel.ts`, `ts/node/backup.ts`                                     | take back the mark "empty" before an account is written or restored              |
| `ts/node/migration/sessionMigrations.ts`, `ts/node/migration/signalMigrations.ts` | two things that were private are exported for the check of a copy                |

### Whose words, whose links

| File                                                                                                                            | Change                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `ts/components/dialog/OpenUrlModal.tsx`, `TermsOfServicePrivacyDialog.tsx`, `ts/components/registration/TermsAndConditions.tsx` | say that terms, privacy policy and donations are Session's                                                                            |
| `HelpSettingsPage.tsx`, `PanelButton.tsx`, `SettingsExternalLinkBasic.tsx`, `SettingsPanelButtonInlineBasic.tsx`                | the help page says that faults of this edition do not go to Session; the buttons can hold a text that `ts/localization` does not have |

### Own mark (`identity/own-face`)

| File                                                                                                                                     | Change                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `build/makeIcons.ts`                                                                                                                     | draws the mark, all icons, the welcome picture and the picture of the Windows installer      |
| `build/icons/`, `build/icon-mac.icns`, `build/icon.ico`, `build/installer-sidebar.bmp`                                                   | drawn by `build/makeIcons.ts`; `build/session_icon_source_1024px.png` is gone                |
| `images/brand/`                                                                                                                          | our pictures; `images/session/` and `images/hero.png` (screens with Session's mark) are gone |
| `ts/components/icon/Icons.tsx`                                                                                                           | `brand` is our mark; `brandThin` and `session` (Session's lettering) are gone                |
| `EmptyMessageView.tsx`, `RegistrationStages.tsx`, `Hero.tsx`, `QrView.tsx`, `AboutView.tsx`, `password.html`, `stylesheets/_global.scss` | our mark, and the name as text from `ts/shared/identity.ts`                                  |
| `ProSettingsPage.tsx`                                                                                                                    | "Session" in plain letters, no mark: Session Pro is not ours                                 |

The About window names Session, its makers and the licence. The texts of `ts/localization` and the pictures of
Session's own offers (`images/cta/`: Session Pro, donations to Session) are unchanged.

### Version

`<version of Session>-better.<N>`, now `1.19.2-better.1`. semver sorts it before the plain version of Session,
so an updater that asked Session's file server would take Session's own release for an update: a channel of our
own has to come first (`hasUpdateChannel()` in `ts/shared/identity.ts`). `own_version_test.ts` holds the order.

### Sandbox on Linux (`fix/keep-the-sandbox`)

Upstream's AppImage starts with `--no-sandbox` from its shortcut, and its packaging step removes the sandbox
helper, also from a deb made in the same call. Here every Linux package has the same content: a launcher
(`build/launcher-script.sh`) in front of the program. Where the system allows the sandbox, the program starts
with it. Where not, a window says so (`ts/node/sandbox_question.ts`) and only a yes starts it without.
`--no-sandbox` or `SESSION_BUT_BETTER_NO_SANDBOX=1` answers the question beforehand. `sandbox_test.ts` runs the
launcher and the packaging step.

### How a copy of 1.18.5-better.1 would take a release of this edition

Read in electron-updater 6.8.9 and app-builder-lib 26.7.0, not tried. Old copies look only at the
releases of `arf-io/session-desktop`, for tags ending in `-better.N`, also those marked as pre-release. They
take the newest one and ask for `better.yml` (Windows), `better-linux.yml` (AppImage) or `better-mac.yml`.
Where that file is missing they only note it in their log and go on as before.

- **Windows:** the new app id makes it a second program. The old one stays installed, with its
  shortcuts and its start with Windows. Removing the old one by hand deletes Session's data folder.
- **Linux AppImage:** the old file is replaced by the new one.
- **Linux deb and rpm:** never updated from inside; the new package installs beside the old one.
- **Mac:** the updater wants the same signature, and the old program's names its own check sum (looked at in the
  published zip), so no update can fit. The old program then shows Session's text for a failed update, which
  sends people to Session's own download page. The start of Session is what destroys the right key.

So a release has `better.yml` and `better-linux.yml`, and **never a `better-mac.yml`**. In every case the new
program has a folder of its own, offers the copy at its first start and writes nothing into the old one.

### Electron 45

Upstream's own move from Electron 40.0.0 to 45.7.0 (its `dev`, December 2026) is taken in before a release of upstream
has it. Electron 40 is no longer mended, and it can crash at the start on Linux: GTK's thread and the program read the
font settings at the same time (electron/electron#53314, mended in 43.5.1). `ci/start-often.mjs` counts such crashes.

### Letting the computer idle again (Linux)

`ts/node/idle_inhibitor.ts` (**new**, used by `ts/node/power_saver_inhibitor.ts`): upstream keeps the computer awake with
`systemd-inhibit … sleep infinity`. Its end left the `sleep` running, and a crash left both, so that the computer did
not idle again; each wake-up added one more. Now there is one, and it ends with the program however that ends.

### Packages

| File                                                                    | Change                                                                                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`                                                          | the deb names everything it needs. Upstream's list takes the place of electron-builder's own and lacks GTK, without which the program does not start, and `libsecret`, without which GNOME's keyring is not used, and `libx11-xcb1`, without which the program does not start on a bare Debian 12 |
| `build/afterPackHook.js`, `.gitignore`                                  | no package is finished without a file of `extraResources`; the list of servers is no longer ignored in `dynamic_assets/`                                                                                                                                                                          |
| `build/checkPackagedWindows.js`                                         | **new**: looks for every window in each finished package                                                                                                                                                                                                                                          |
| `build/removeDeleted.js`, `build/copySource.ts`, `build/buildConfig.ts` | **new**, and called: what was deleted in the source does not stay in `app/`; the window of the copy goes along                                                                                                                                                                                    |
| `build/apparmor-profile.tpl`                                            | **new**: allows the sandbox for the installed program                                                                                                                                                                                                                                             |
| `build/README.md`, `README.md`, `.eslintignore`                         | say what holds for this edition                                                                                                                                                                                                                                                                   |

## 3. Fork infrastructure

The workflows of the old edition (sync, tags, releases) are removed; their scripts in `.github/sbb/` are still
there and nothing calls them. There is no release process yet.

`.forgejo/workflows/ci.yml` tests the pulls into `integration` and `main`: `ci/build.sh`, `ci/lint.sh`,
`ci/test.sh`. The parts of the tests are named in `ci/parts.json` (`ci/parts.mjs`). At least 70 % of the changed lines must
run (`ci/changed-lines.mjs`). `ci/env.sh` holds the versions of Node and pnpm.

`ci/packages.sh` makes the deb and the AppImage and starts the deb twice (`ci/real-start.mjs`): on a system that
holds only what the deb names as needed (`ci/only-what-it-needs.sh`), without a network, on a screen that nobody
sees, beside a made-up folder of Session that has to stay as it is. The scripts have tests beside them.

`ci/share.mjs` tries the shared mode in both packages with a real keyring of GNOME: a made-up Session is opened in
place and can still use its key and its messages afterwards; without its entry in the keyring the program refuses,
changes nothing and makes no new entry.

`ci/order.mjs` tries the rescue of a damaged folder with the published programs themselves, with the mouse: 1.18.5-better.1 makes an account, Session 1.19.2
locks its key, 1.18.5-better.1 writes a wrong one, ours finds the right one, and Session 1.19.2 locks the wrong one over
it afterwards. `ci/windows-order.mjs` and `ci/windows-install.ps1` are for a Windows that is thrown away afterwards
(`.github/workflows/windows.yml`). They run on GitHub from the checkpoint of `main`, on a branch `check/...` that releases nothing;
`ci/submodules.mjs` fetches the submodules there, and `ci/blackened.mjs` takes keys and accounts out of the logs. `ci/update-file.mjs` writes the update file for a release. `ONLY=share SHARES=20 ci/packages.sh start` repeats the good case.

---

## Backlog (not implemented)

- Multi-person chat sessions. Wolf Pup already has a version of this.
- Multi-person video calls. Wolf Pup already has a version of this. Upstream calls are one-to-one
  WebRTC with no mid-call renegotiation, so group calls need a story for unmodified clients.
