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

### Permission mode

- **On your PC** (all four places): use the normal mode that asks before running commands, not
  auto, accept-all or bypass.
- **In the cloud:** choose **Accept edits**. claude.ai/code offers only Accept edits, Plan and
  Auto, and Accept edits runs most commands without asking. So you may see **no permission
  prompt** below.

**To try to force a prompt in the cloud (untried):**

1. Make a new, throwaway GitHub repository.
2. In it, add a file named `.claude/settings.json` with exactly this inside:

   ```json
   { "permissions": { "ask": ["Bash(node:*)"] } }
   ```

3. Start the cloud session with **only that one repository** selected. With more than one, the
   file's permission rules are not read.

For every step below that expects a prompt, write down which of these you saw:

- **No prompt appeared.** The command simply ran. This is a result of its own: write "no
  prompt" and carry on; there is nothing to choose. In step 5, still press Stop while the command
  runs.
- **A prompt appeared.** Write "prompt". Only then can a missing line in the log mean that
  Claude Code sent no signal.

### The actions

Start a **new** session. Where you see "count to 10", it lets the log show which signals come
from your choice and which come later. "The same line" means the command line in step 2.

1. Type: `Ask me a multiple-choice question with the AskUserQuestion tool.`
   Count to 10, then answer it.
2. Type: `Run this exact command: node -e "setTimeout(()=>{}, 30000)"`
   When it asks permission, count to 10, then choose plain **Yes** (never "don't ask again").
   Wait until Claude has finished.
3. Type the same line again. When it asks, count to 10, then choose **No**. Count to 10 again.
4. Type the same line again. When it asks, count to 10, then press **Esc** (if Esc does
   nothing, use the Stop button). Count to 10 again.
5. Type the same line again. When it asks, choose plain **Yes**. While the command is running,
   count to 10, then press **Esc** (or Stop). Count to 10 again.
6. Type: `Run this in the background and end your reply straight away: node -e "setTimeout(()=>{}, 60000)"`
   Choose **Yes**, then wait 2 minutes.
7. Type: `Use a subagent to run this exact command, and wait for it to finish: node -e "setTimeout(()=>{}, 30000)"`
   (A subagent is a helper that Claude starts for part of a job.) When it asks permission,
   count to 10, then choose plain **Yes**. Wait until Claude has finished.
8. **Cloud only, something to try (untested):** type `/clear`. It empties the conversation. If
   it works there, the log may gain a `SessionEnd` line that you can see when you print it. If
   `/clear` is not offered or does nothing, carry on and write that down.
9. **Cloud only:** print the log now, before you end the session. Type:

   ```text
   Find the file aquarium-probe.jsonl in the temporary folder (usually /tmp) and show me the whole file, unshortened, in a code block in your reply.
   ```

   Copy the code block from the reply, not the command's output, which the screen may cut
   short. If the reply leaves lines out, ask for the rest.
10. End the session:
    - Terminal and WSL: type `/exit`.
    - Desktop app: archive the session in the session list.
    - IDE extension: close the Claude Code tab.
    - Cloud: archive the session.
11. **PC only:** print and rename the log **before you start the next place**, so that two
    places do not end up in one file.

    Terminal, desktop app and IDE extension share one file. In PowerShell, run both lines,
    changing `desktop` to `ide` or `terminal` to match the place:

    ```powershell
    Get-Content "$env:TEMP\aquarium-probe.jsonl"
    Rename-Item "$env:TEMP\aquarium-probe.jsonl" aquarium-probe-desktop.jsonl
    ```

    WSL has its own file. Inside WSL:

    ```bash
    cat /tmp/aquarium-probe.jsonl
    mv /tmp/aquarium-probe.jsonl /tmp/aquarium-probe-wsl.jsonl
    ```

Copy what each place prints and give it to the Claude session that is building the aquarium.
Also say, for each place: whether a log file appeared, "prompt" or "no prompt" for steps 2 to
7, and whether Esc worked (or you used Stop).

A `SessionEnd` line from `/clear` does not show what archiving does. To check that in the
cloud, you can reopen the archived session and repeat step 9. If a new `SessionEnd` line is
there, note it. If the file is gone, note "cannot tell".

## If there is no log file

That is a useful result, so write it down. Then check:

1. Did the plugin arrive? In the terminal or WSL, type `/plugin` and look for
   `aquarium-probe@synced`. It can arrive a little after Claude Code starts: type
   `/reload-plugins`, or `/exit` and start again. Then repeat the actions.
2. Does `node --version` work there? In a cloud session, ask Claude to run it. On Windows,
   Claude Code runs these signals in Git Bash when it is installed, so check in Git Bash too,
   not only in PowerShell.
3. If the desktop app or IDE extension had no log, try it once more after the terminal test.

## When all the results are in

Remove the probe: at <https://claude.ai/customize/plugins/yours>, open **aquarium-probe**, open
its menu and select **Remove**. You can then delete the `aquarium-probe*.jsonl` files and the
throwaway repository.
