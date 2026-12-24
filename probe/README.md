# Aquarium probe

A temporary Claude Code plugin. It finds out which signals ("hook events") Claude Code sends
in each place you run it, before the real aquarium is built.

Each time something happens it adds one line to a file called `aquarium-probe.jsonl` in that
computer's temporary folder. A line holds the time, the first 8 characters of the session's id,
the event's name, the names of its fields, the tool's name, whether something was interrupted,
the short name of an error, and a few counts and settings. It never holds your prompts,
commands, answers or file contents, and it sends nothing anywhere.

## Before you start

1. `node` must work in every place you test. Type `node --version` and check that a version
   number appears:
   - **Windows** (terminal, desktop app, IDE extension): in PowerShell.
   - **WSL**: inside WSL. It needs its own copy of Node.
   - **Cloud**: nothing to do now.
2. Sign in to Claude Code with the same claude.ai account everywhere. In the terminal and WSL,
   `claude --version` must show 2.1.273 or higher.

## Add the probe to your account

1. Make a `.zip` of this `probe` folder (or ask Claude to make it for you).
2. Open <https://claude.ai/customize/plugins>.
3. Select **Add** (or **New**), then **Upload plugin**, choose the zip and select **Upload**.
4. Close other Claude Code sessions on your PC if you can. They write into the same file.
   Each line shows which session it came from, so they can be told apart, but a shorter file
   is easier to read.

## Run the test in each place

Do all five, in this order:

1. A new cloud session on claude.ai/code.
2. The desktop app, in a session on a folder on your PC (not a cloud session).
3. The IDE extension, on a Windows folder (not a WSL window).
4. Windows terminal (PowerShell).
5. WSL.

The desktop app and IDE come before the terminal so you can see whether they get the plugin on
their own.

### The actions

Start a **new** session. Use the normal permission mode that asks before running commands (not
auto, accept-all or bypass). Where you see "count to 10", it lets the log show which signals
come from your choice and which come later.

1. Type: `Ask me a multiple-choice question with the AskUserQuestion tool.`
   Count to 10, then answer it.
2. Type: `Run this exact command: node -e "setTimeout(()=>{}, 30000)"`
   When it asks permission, count to 10, then choose plain **Yes** (never "don't ask again").
   Wait until Claude has finished.
3. Type the same line again. Count to 10, then choose **No**. Count to 10 again.
4. Type the same line again. Count to 10, then press **Esc** (if Esc does nothing, use the
   Stop button). Count to 10 again.
5. Type: `Run this in the background and end your reply straight away: node -e "setTimeout(()=>{}, 60000)"`
   Choose **Yes**, then wait 2 minutes.
6. Type: `Use a subagent to run this exact command, and wait for it to finish: node -e "setTimeout(()=>{}, 30000)"`
   (A subagent is a helper that Claude starts for part of a job.) When it asks permission,
   count to 10, then choose plain **Yes**. Wait until Claude has finished.
7. **Cloud only, something to try (untested):** type `/clear`. It empties the conversation. If
   it works there, the log may gain a `SessionEnd` line that you can see when you print it. If
   `/clear` is not offered or does nothing, carry on and write that down.
8. **Cloud only:** print the log now (see below), before you end the session.
9. End the session:
   - Terminal and WSL: type `/exit`.
   - Desktop app: archive the session in the session list.
   - IDE extension: close the Claude Code tab.
   - Cloud: archive the session.

Write down for each place: did a log file appear, did each permission prompt appear
(including the subagent's), and did Esc work (or did you use Stop).

## Print the log

Copy what each place prints and give it to the Claude session that is building the aquarium.

**Cloud session.** Type into that same session:

```text
Find the file aquarium-probe.jsonl in the temporary folder (usually /tmp) and print all of it.
```

A `SessionEnd` line from `/clear` does not show what archiving does. To check that, you can
reopen the archived session and ask again. If a new `SessionEnd` line is there, note it. If the
file is gone, note "cannot tell".

**Terminal, desktop app, IDE extension.** In PowerShell:

```powershell
Get-Content "$env:TEMP\aquarium-probe.jsonl"
```

These three share one temporary folder, so rename the file **after each of them**, before you
start the next. Change the last word to `desktop`, `ide` or `terminal`:

```powershell
Rename-Item "$env:TEMP\aquarium-probe.jsonl" aquarium-probe-desktop.jsonl
```

**WSL.** Inside WSL:

```bash
cat /tmp/aquarium-probe.jsonl
mv /tmp/aquarium-probe.jsonl /tmp/aquarium-probe-wsl.jsonl
```

## If there is no log file

That is a useful result, so write it down. Then check:

1. Did the plugin arrive? In the terminal or WSL, type `/plugin` and look for
   `aquarium-probe@synced`. It can arrive a little after Claude Code starts: type
   `/reload-plugins`, or `/exit` and start again. Then repeat the actions.
2. Does `node --version` work there? In a cloud session, ask Claude to run it.
3. If the desktop app or IDE extension had no log, try it once more after the terminal test.

## When all the results are in

Remove the probe: at <https://claude.ai/customize/plugins/yours>, open **aquarium-probe**, open
its menu and select **Remove**. You can then delete the `aquarium-probe*.jsonl` files.
