# Skizz for AI assistants (MCP)

A small [Model Context Protocol](https://modelcontextprotocol.io) server that lets an assistant such as Claude Code, OpenCode, Claude Desktop, Cursor or Gemini CLI read your drawings and add diagrams, slides and speaker notes to them. It runs **on your machine**, reads and writes your drawings repository with **your own GitHub token**, and contacts nothing else. No dependency to install: Node 20 or later is enough.

## What it can do

| Tool | Effect |
| --- | --- |
| `list_drawings` | Lists your drawings. |
| `read_drawing` | Element count, every text, and the slides with their notes. |
| `create_drawing` | Creates an empty drawing (never overwrites). |
| `add_diagram` | Adds a flowchart from nodes and links, laid out for you. |
| `add_slide` | Adds a slide with a title, bullets and optional speaker notes. |
| `set_slide_notes` | Sets the notes of a slide, by number or name. |
| `search_text` | Finds drawings containing a word. |

Each change is one commit in your repository, so Skizz's history shows it and can restore the earlier version. Reload Skizz to see a change.

## Set it up

1. Make a **fine-grained token** on GitHub (Settings, Developer settings, Personal access tokens), limited to your drawings repository only, with the **Contents: read and write** permission. Type it yourself where your assistant asks for secrets; do not paste it into a chat.
2. Add the server (replace the path and the repository name):

   Claude Code:
   ```
   claude mcp add skizz --env SKIZZ_REPO=you/your-drawings --env SKIZZ_GITHUB_TOKEN=... -- node /path/to/skizz/mcp/server.mjs
   ```

   OpenCode (`opencode.json`):
   ```json
   { "mcp": { "skizz": { "type": "local", "command": ["node", "/path/to/skizz/mcp/server.mjs"], "environment": { "SKIZZ_REPO": "you/your-drawings", "SKIZZ_GITHUB_TOKEN": "..." } } } }
   ```

   Claude Desktop, Cursor and others take the same command and two environment variables in their MCP settings.
3. Ask: "Add a diagram of our signup flow to `plans/signup`", or "Make a 5-slide talk about X in `talks/x`".

## Good to know

- The token lives only in that environment variable. The server sends it only to `api.github.com`, in the request header, and never prints it.
- If you saved the drawing in Skizz while the assistant was writing, the assistant is told to read it again instead of overwriting your work.
- The words of a drawing reach your assistant marked as data, because other people can type in a shared drawing: keep an eye on what your assistant does after reading one you did not write.
- Web chats (ChatGPT or Claude in the browser) cannot reach a program on your computer. For them, use the AI assistant inside Skizz: it hands you a request to paste into any chat and reads the answer back.
