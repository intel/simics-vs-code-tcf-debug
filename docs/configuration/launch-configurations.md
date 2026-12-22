# Launch configurations

A debug session is started from a `simics-target-debug` configuration in
`.vscode/launch.json`:

```json
{
  "type": "simics-target-debug",
  "request": "attach",
  "name": "Attach to TCF agent",
  "host": "localhost",
  "port": 1534
}
```

Without a `launch.json`, selecting the "Simics Target Debug" debugger
attaches to `localhost:1534`.

## Attributes

| Attribute        | Default     | Description                                                                             |
| ---------------- | ----------- | --------------------------------------------------------------------------------------- |
| `host`           | `localhost` | Host name or IP address of the TCF agent.                                               |
| `port`           | `1534`      | TCP port of the TCF agent.                                                              |
| `connectTimeout` | `10000`     | Milliseconds to wait for the connection and the agent's `Locator.Hello`.                |
| `symbolFiles`    | `[]`        | Symbol files to load when attaching, see [Symbol files](/configuration/symbol-files).   |
| `pathMap`        | `[]`        | Source path mapping rules, see [Path mapping](/configuration/path-mapping).             |

Options that are the same for all debug sessions are not attributes of the
configuration. They are [settings](/configuration/settings).

## Launch configurations editor

**Simics Target Debug: Edit Launch Configurations** in the Command Palette
opens the `simics-target-debug` configurations of `.vscode/launch.json` in a
form, like the Settings editor: the configuration names on the left, the
attributes of the selected one on the right. With several workspace folders
it asks which folder to use, and it creates `launch.json` if there is none.

The buttons in the editor title switch between the form and the text of
`launch.json`, and **Open With...** on `launch.json` offers the form too.

![The launch configurations editor with four parts marked](../images/launch-configurations.png)

1. The `simics-target-debug` configurations of `launch.json`, with the
   buttons **+** and **Delete All** above them.
2. **Start Debugging**, **Duplicate** and **Delete** for the selected
   configuration.
3. The **Target Access** checkbox above the symbol files, see
   [Target Access](#target-access).
4. The **Applies to** row of a symbol file, see
   [Symbol files and path map rules](#symbol-files-and-path-map-rules).
5. **Open launch.json as Text** and **Open Settings** in the editor title.

### Manage configurations

- The **+** button above the list adds a configuration, and **Delete All**
  deletes all `simics-target-debug` configurations, after asking. Other
  configurations in `launch.json` are kept.
- Each configuration has the buttons **Start Debugging**, **Duplicate** and
  **Delete**. New names are made unique.
- **Start Debugging** is disabled while a session to the same agent (host and
  port) runs, and while the name or a required value is empty.

### Edit attributes

- Each change is written to `launch.json` and saved at once. Only the changed
  value is rewritten, so comments, formatting and other debug types are kept.
- Text boxes write their value when they lose focus or Enter is pressed.
  **Reset** removes an attribute, so its default is used.
- Changes made in the text editor show up in the form at once. While
  `launch.json` has syntax errors the form is read-only.
- Of VS Code's own options only `internalConsoleOptions` (when to open the
  Debug Console) is shown, under **Advanced** at the end, with
  `connectTimeout`. Others, like `preLaunchTask`, are listed under **Other
  Attributes** when set, and can be edited in the text.
- The options that apply to all configurations are
  [settings](/configuration/settings). **Open Settings** in the editor title
  and the link at the end of the form open them.

### Symbol files and path map rules

`symbolFiles` and `pathMap` are edited as lists, with a block for each
symbol file or rule.

- The path of a symbol file and the destination of a path map rule have
  buttons to browse for it. A destination that does not exist on this host is
  marked.
- **Applies to** chooses the contexts of the symbol file or rule, see
  [Selecting contexts](/configuration/contexts). When it shows "All
  contexts", the file or rule applies to all contexts.
- Each context is a tag. Its **×** removes it. Type a context ID after the
  last tag and press Enter or a comma, or leave the box, to add it. Pasted
  text with commas becomes several tags. Backspace in the empty box removes
  the last tag. Symbol files also take context names.
- **Pick…** opens a checklist of the contexts of the agent below the row,
  see [Pick contexts](/configuration/contexts#pick-contexts).
- **Use a query** replaces the tags with a box for a context query, see
  [Write a query](/configuration/contexts#write-a-query), and puts the cursor
  in it. **Pick instead** goes back to the tags and opens the checklist of
  **Pick…**. A file or rule has contexts or a query, not both:
  `launch.json` changes when you type a query or add a tag.

Attributes in the `launch` section of a `.code-workspace` file are not shown.

### Target Access

To list the contexts for **Pick…**, to suggest names and values in a query,
and to show what a query selects, the editor reads the contexts of the
agent. While a debug session to the agent of the configuration (the same
host and port) runs, it uses that session. The editor can also connect to
the agent itself, if you allow it with the **Target Access** checkbox below
the title of **Symbol Files** and of **Path Map**. When Target Access is
on, the editor connects; while a session to the agent runs, it still reads
from the session:

![Target Access, allowed and connected](../images/target-access.png){width=565}

- **Allow the editor to connect to the agent at host:port** turns Target
  Access on for that address. It is off by default. The two checkboxes are
  the same setting: checking one checks the other.
- The editor only reads the contexts. It never stops, resumes or changes
  the target.
- The choice is saved for this workspace on this computer, for each agent
  address. It is not in `launch.json`, so it is not shared with others.
  When you change the host or the port, the box shows the choice for the
  new address.
- When it is on, the line below the box tells how many contexts the editor
  read. **Read again** reads them again, for example after the target has
  booted. If the connection fails, the line shows the error and **Try
  again**.
- When Target Access is off and no session to the agent runs, **Pick…**
  asks first, below the row: **Allow and Connect** turns Target Access on
  and connects, **Not Now** closes the question. The link **Connect to the
  agent** below a query asks the same.
- The editor closes its connection when no open launch configurations
  editor uses the address, and when Target Access is turned off.
