# Changelog

All notable changes to the Simics Target Debug extension will be documented here.

## [Unreleased]

### Added

- A **Target Access** checkbox under **Symbol Files** and **Path Map** in
  the launch configurations editor lets the editor connect to the agent
  itself, read only, so that **Pick…** and context queries work without a
  debug session. It is off by default and saved per agent address in the
  workspace, not in `launch.json`.
- Context queries are checked as you type them. The context picker shows
  the first problem at the top of its list; the launch configurations
  editor marks the wrong parts, and hovering over them tells what is wrong.
  A query with problems is not saved.
- The agent checks a context query too (`ContextQuery.query`), while a
  session to the agent runs or, in the launch configurations editor, with
  Target Access. The context picker tells how many contexts it selects. The
  launch configurations editor lists them below the query, and for a symbol
  file which of them get the file and whose symbol files the others use.
  Contexts without state inside a context with state, such as a processor's
  register groups, are counted but not listed.
- Context queries get suggestions as you type them: wildcards, the
  attributes the agent compares (`ContextQuery.getAttrNames`), the names of
  the contexts a part can match, and values such as context IDs. For symbol
  files and path map rules, only the contexts of **Pick…** and their
  ancestors are suggested. Contexts without state inside a context with
  state are not suggested.
- The filter of the **Pick…** checklist in the launch configurations
  editor matches the typed characters in order in the name of a context,
  such as `bc0` for `board.cpu0`, and marks the matched characters. The
  contexts with the most typed characters next to each other come first.

### Changed

- In TCF Launch Configurations, the Contexts column of Symbol Files and
  Path Map is replaced by an **Applies to** row below each item. The
  contexts are tags that you can type, remove, or check in a list with
  **Pick…**; **Use a query** writes a context query instead.
- The checklist of contexts is sorted by name, with numbers by value:
  `cpu2` comes before `cpu10`.
- The checklist of contexts for symbol files and path map rules, in the
  context picker and in **Pick…** of the launch configurations editor,
  lists the contexts that are their own symbol group (`SymbolsGroup`)
  and can be suspended (`CanSuspend`), such as processor cores and
  processes, instead of the contexts with state. Threads are no longer
  listed, as they use the symbols of their process. Function breakpoints
  still list the contexts with state.

## [0.8.0] - 2026-12-22

### Added

- The Call Stack view shows the run control context hierarchy: each context
  with child contexts, such as a process of the Linux tracker, is a nested
  session with its threads. Turn it off with the setting
  `simics-target-debug.callStack.hierarchy`. Turning off
  `simics-target-debug.callStack.compact` gives every context a row of its
  own. Containers with a single thread, such as most processes, show the
  thread in the session above.
- **Simics Target Debug: Open Settings** shows the extension's settings in
  the Settings editor. The Consoles view and TCF Launch Configurations have
  a gear button for it.
- Snapshots view in the Run and Debug side bar: take, restore and delete
  Simics snapshots, one at a time or all at once. New snapshots get a
  name of your own, or one picked like `take-snapshot` does. It uses the
  Simics `SimUtils` service, and is disabled when the agent does not have
  its snapshot commands.
- The Path Maps view lists the agent's rules from elsewhere, for example
  added with `add-pathmap-entry` in Simics, read-only under
  **Added Elsewhere**, like the Symbol Files view does.
- A path map rule can apply to several contexts: `pathMap` rules take a
  `contexts` list of context IDs. Each context is sent to the agent as a rule
  of its own. The old `context` is deprecated.
- Function breakpoints can be scoped with a TCF context query, written as
  `start_kernel @? **/HasState=true`. It is sent as the `ContextQuery`
  breakpoint property. **Add Function Breakpoint...** in Symbol Files also
  works for files with a context query.
- A symbol file can apply to several contexts: `symbolFiles` entries take
  a `contexts` list of IDs or names. The file is added to the memory map of
  each context.

### Changed

- Options that are the same for every session are settings instead of
  launch configuration attributes, and are ignored in `launch.json`:
  `consoles.simicsCli.*` are `simics-target-debug.console.*`,
  `disassemblyFunctionHeaders` is
  `simics-target-debug.disassembly.functionHeaders`, and `traceTcf` and
  `traceTcfSilence` are `simics-target-debug.tcfTrace.enabled` and
  `simics-target-debug.tcfTrace.silence`. The Consoles view's lock button
  saves Editing Keys in the settings.
- The TCF trace silence rules are `"service/type/name"` strings instead of
  objects, so the Settings editor can edit them. settings.json suggests
  services and message types.
  Stay in Console is gone from TCF Launch Configurations,
  turn off `debug.focusEditorOnBreak` instead.
- Symbol files, function breakpoints and path map rules pick their contexts
  the same way: a menu with all contexts, the selected call-stack context, a
  checklist of contexts, or a context query. In TCF Launch Configurations,
  the Contexts column of Symbol Files and Path Map chooses all contexts, a
  list of contexts, or a query, and can pick contexts from a running session
  to the agent.
- The `context` of a symbol file is deprecated, use `contexts`. A symbol file
  can no longer have both contexts and a `contextQuery`.
- In TCF Launch Configurations, the Start, Duplicate and Delete buttons
  above the form, and the Add and Delete All buttons above the list, stay
  visible when you scroll.

### Fixed

- The extension ID has been corrected from `intel-simics.simics-target-debug` to
  `intel-corporation.simics-target-debug`. VS Code sees it as a new extension:
  uninstall the old one.
- Source breakpoints no longer get a `target=` prefix on their file name
  when the agent has a path map rule for the target file system, such as
  `add-pathmap-entry "target=/host" ...` for binaries found by the Linux
  tracker. Such breakpoints never resolved.
- The file pickers for symbol files now offer the standard file dialog, a `..` entry, and pick files in the
  current folder ([#29](https://github.com/intel/simics-vs-code-tcf-debug/issues/29)).

- The Start button in TCF Launch Configurations is no longer disabled while
  any Simics Target Debug session runs, only for configurations that connect
  to an agent (host and port) that already has a session.
- The prompts for adding and editing symbol files, the context picker and
  the symbol prompt of function breakpoints stay open when VS Code loses
  focus, so you can copy an address or context from another window. Press
  Escape to cancel them.

## [0.6.0] - 2026-11-02

Initial release.
