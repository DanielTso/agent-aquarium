# Agent Aquarium

A fish tank for your tablet. Every Claude Code session, in the cloud or on your PC, is one fish.
Working fish swim around. A fish that needs you comes to the front and taps the glass.

It only shows you things. Nothing you do on the tablet reaches a session.

There are three parts:

- a **plugin** that runs inside your Claude Code sessions and reports a few facts about each
- a **relay**, a small free Cloudflare program in your own account, that holds the current list
- the **tank page**, which your tablet opens from the relay

## What you need

- A Windows PC (Linux and WSL work too)
- [Node.js](https://nodejs.org), the version marked LTS, 22.19 or newer
- [Git](https://git-scm.com)
- A free Cloudflare account. Create it at [dash.cloudflare.com](https://dash.cloudflare.com) and
  confirm the email they send you **before** you run setup: the sign-in step gives up after about
  two minutes
- Your claude.ai account, and the tablet

## Set it up

1. Install Node.js and Git, then open **PowerShell** or **Windows Terminal**.
2. Copy this project to your PC. Get the address from the green **Code** button on the project's
   GitHub page:

   ```
   git clone THE-ADDRESS-YOU-COPIED
   cd agent-aquarium
   ```

3. Run the setup, yourself, in your own window. Do not ask Claude Code to run it: the keys would end
   up in the chat, and the script refuses.

   ```
   node scripts/setup.mjs
   ```

   It tells you what it is doing at each of its five steps. A browser window opens for you to sign in
   to Cloudflare. The first time, it may also ask you to choose a short `workers.dev` name, which
   becomes part of your tank's address.

4. At the end it lists three things for you to do:
   - **Report key:** save it on claude.ai, as a network secret of your Default cloud environment
     (older apps call these API credentials).
     It is shown only once. Do not paste it into a chat.
   - **Plugin:** upload the file it made in your Downloads folder
     (claude.ai, Customize, Plugins, Add, Upload plugin).
   - **Tablet:** scan the QR code with the tablet's camera.

If something fails, the script says what went wrong and what to do. It is safe to run again.

Cloud sessions started after the upload get the plugin from your account. Claude Code on your PC should
too, when signed in with the same account: type `/plugin` in a session to check. This has not been
checked yet for the desktop app, the IDE extension or WSL.

### WSL

WSL has its own home folder, so it needs its own copy of the key, and Node.js installed inside it.
In a WSL window, with your Windows user name in place of `YOUR-NAME`:

```
mkdir -p ~/.claude
cp "/mnt/c/Users/YOUR-NAME/.claude/aquarium-key" ~/.claude/
chmod 600 ~/.claude/aquarium-key
```

## Later

- **Update** (after `git pull`): run `node scripts/setup.mjs` again. Your keys stay the same.
  Upload the new plugin file.
- **New keys** (a key leaked, or you lost the pairing link): run `node scripts/setup.mjs --new-keys`.
  Then save the new report key on claude.ai, pair the tablet again, and redo the WSL copy.

## Remove it

1. On claude.ai, remove the plugin (Customize, Plugins).
2. On claude.ai/code, delete the `X-Aquarium-Key` network secret from your Default environment.
3. Delete the relay. In the project folder, run these, and answer `y` when Cloudflare asks. This also
   deletes the session list it stored.

   ```
   cd relay
   node node_modules/wrangler/bin/wrangler.js delete
   ```

4. Delete `.claude/aquarium-key` from your user folder (and from WSL), and `agent-aquarium-plugin.zip`
   from Downloads. On the tablet, clear the browser's stored data for the tank's address.

## What leaves your machine

While it is in use, each session with the plugin sends small reports to **your relay**, over HTTPS:

| Sent | Example or meaning |
|---|---|
| Session id | the id Claude Code gave the session, and a subagent's id |
| Where it runs | cloud or PC |
| Label | the repository's name, or else the folder's name (not its path) |
| Title | the session's own name, if it has one. A name you set with `--name` or `/rename` is your typed text, and is sent as it is; a tool can set one too. Titles Claude Code makes up itself are not sent |
| State and time | working, needs you, your turn, sick or gone |
| Tool and "needs" line | the tool's name, plus at most a program or file name: `Bash: git`, `Edit: notes.md`. Questions and plans say only "has a question" or "plan to approve" |
| Context | how full the session's context window is, in percent |
| Cloud link | the claude.ai reference of a cloud session, so the tablet can link to it |

**Not sent:** what you type (apart from such a name), what Claude writes, command arguments, file
contents, folder paths and the text of questions.

- The relay keeps the latest state of each session. It forgets a session that has ended, or one with no
  news for 12 hours. One that is waiting for you is not forgotten by time: it is kept until a report
  ends the wait, such as the awaited step finishing or the turn or session ending. If none ever comes,
  it stays until you delete the relay. Releasing such a fish on the tablet only hides it there.
- Two keys protect the relay. The **report key** can only add reports. The **view key**, inside the
  pairing link, can only look. Anyone who has the link can watch your tank.
- The tank page loads nothing from anywhere but your relay.
- Setup itself downloads tools from the npm registry and signs in to Cloudflare.

## For developers

```
cd relay && npm ci && npm test && cd ..
node --test "plugin/test/*.test.mjs"
node --test "scripts/test/*.test.mjs"
```

The script tests use a stand-in for Cloudflare's tool and touch nothing online. They need the relay's
packages installed first. The design is in [`docs/superpowers/specs`](docs/superpowers/specs).
