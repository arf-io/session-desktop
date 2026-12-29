# Session, but Better

Session, but Better is a desktop client for the [Session](https://getsession.org) private
messenger. It is built from [session-foundation/session-desktop](https://github.com/session-foundation/session-desktop)
and adds:

- **Fullscreen calls and screen sharing.** Put a call on the whole display, and share a window or
  a screen during it, at the same time.
- **Multiple live accounts.** Several Session accounts at once, each in its own window. All of them
  receive messages and calls, whichever one is on screen.

It works on **the same network, with the same protocol, as Session**: you can message and call anyone
who uses Session. It keeps its messages in **a folder of its own** and stands beside an installed
Session without touching it.

> Session, but Better is an independent fork, not a product of the Session Technology Foundation.
> Please report problems with these builds here, not to upstream.

## Download

The packages are on the [releases page](https://github.com/arf-io/session-desktop/releases), each with its check sum.

> **Do you have 1.18.5-better.1?** That version can cost you the access to your messages on a computer where Session 1.19
> or newer has been used. Quit it and Session, install this version, start it, and choose **Copy**. It finds your old
> messages and copies them into a folder of its own. If Session has locked them, it asks whether it may unlock them: say
> yes. **Do not open Session before you have seen your old messages here.** On Windows, do not uninstall 1.18.5-better.1
> or Session before that either: their uninstaller deletes the old folder with the messages.

**Updates.** This program does not update itself yet and does not look for new versions.

**Alongside Session.** Both can be installed and can run at the same time. They share neither folder,
key nor settings. Accounts and messages of Session do not appear here by themselves: at the first start
you are asked whether to copy them. Sharing one folder with Session is possible too, and off by default.

## Using the extra features

- **Fullscreen**: during a call, use the fullscreen button in the call controls. Press **Esc** or
  use the "Exit Full Screen" pill to leave.
- **Screen sharing**: during a call, use the share button and pick a window or screen. On macOS,
  the first share asks for Screen Recording permission. Sharing replaces your camera and restores
  it when you stop.
- **Accounts**: the people icon in the left bar opens the account switcher. "Add account" opens a
  new window with Session's normal sign-up and restore flow. "Background" keeps an account running
  when you start Session, but Better. "Remove from this list" never deletes an account's messages; its data
  stays on disk.

## What is different from upstream

Every change is documented, file by file, with its compatibility notes, what was verified and
known limits, in **[docs/MODIFICATIONS.md](docs/MODIFICATIONS.md)**.

## Branches

| Branch        | Contents                                               |
| ------------- | ------------------------------------------------------ |
| `main`        | the newest checked state                               |
| `integration` | where finished work comes together; upstream's v1.19.2 |
| `development` | work in progress                                       |

## Whose work this is

The program is Session Desktop, made by the [Session Technology Foundation](https://github.com/session-foundation/session-desktop)
and its contributors, licensed under the [GPL-3.0](LICENSE). ARF changed it, under the same licence; the list
is in [docs/MODIFICATIONS.md](docs/MODIFICATIONS.md). The mark and the icon of this program are ARF's own drawing.
Where the program speaks of "Session" it means the network, the service and Session Pro, which are not ours.

## Building from source

Session, but Better is upstream Session Desktop with ARF's changes applied, so it builds exactly as
upstream does (see [CONTRIBUTING.md](CONTRIBUTING.md)): Node from `.nvmrc` and pnpm via corepack.
Then `pnpm install`, `pnpm build`, `pnpm test`, and `pnpm start-prod`, which runs against a
separate development data directory. `pnpm build-release` produces installers for the platform
you build on.

## License

GPL-3.0, as upstream; see [LICENSE](LICENSE). Session, but Better builds on the work of the Session
Technology Foundation and the Session contributors, among them Audric Ackermann, whose work is in the
changes listed above too.
