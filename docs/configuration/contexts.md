# Selecting contexts

A context is a part of the target that the agent debugs, such as a processor
core or, with OS awareness, a process or a thread.
[Symbol files](/configuration/symbol-files),
[path map rules](/configuration/path-mapping) and
[function breakpoints](/debugging/breakpoints#limit-a-function-breakpoint-to-selected-contexts)
apply to all contexts unless you select some of them. All three select
contexts in the same way.

## Ways to select contexts

- **All contexts** is the default. The launch configurations editor shows
  it as "All contexts" in the empty box.
- **Listed contexts** are given by their context IDs. Symbol files also take
  context names.
- A **context query** is a TCF context query. The agent finds the contexts
  that match it.

In `launch.json`, symbol files and path map rules have the attributes
`contexts` and `contextQuery` for this:

```json
{ "path": "build/app.elf", "contexts": ["board.mb.cpu0.core[0][0]"] },
{ "path": "build/driver.elf", "contextQuery": "**/HasState=true" }
```

Use one of them, not both. An entry with both is ignored, with an error in
the Debug Console. The older `context`, a single context, still works but is
deprecated; use `contexts` instead.

A function breakpoint has its contexts in its name, see
[Breakpoints](/debugging/breakpoints#limit-a-function-breakpoint-to-selected-contexts).

## Context queries

A context query is evaluated by the agent. Some examples:

| Query                      | Selects                                                                     |
| -------------------------- | --------------------------------------------------------------------------- |
| `**/HasState=true`         | All contexts that can run and be stopped, for example all processors.       |
| `/server/**/HasState=true` | Such contexts below the top-level context named `server`.                   |
| `ID=cpu0`                  | The context with the ID `cpu0`.                                             |
| `ID=cpu0,HasState=true`    | The context with the ID `cpu0`, if it can run and be stopped.               |
| `ID="board.cpu[0]"`        | The context with the ID `board.cpu[0]`.                                     |

To select a few given contexts, use **Listed contexts** instead of a query.

The parts of a query, separated by `/`, are a path down the context tree.
The wildcards stand for levels of that path: `*` for exactly one level,
`**` for zero or more levels. So `board/*/HasState=true` selects the
contexts that can run two levels below `board`, and
`board/**/HasState=true` selects them at any level below it. A query that
starts with `/` starts at the top level; without it, the path can start at
any level. That is why `*` and `**` alone both select all contexts.

Names and values with other characters than letters, digits and `_`, such
as `.` and `[`, must be in double quotes. Inside them, write `"` as `\"` and
`\` as `\\`. Values are compared exactly, they have no wildcards.
`HasState` is `true` or `false`; the agent takes any other value, such as
`True`, as `false`.

The syntax is described with the Context Query service in the
[TCF documentation](https://download.eclipse.org/tools/tcf/tcf-docs/).

The context picker and the launch configurations editor check a query as
you type it. When you stop typing for five seconds, or press Enter or leave
the box, the problems show. The context picker shows the first problem at
the top of its list. The launch configurations editor marks the wrong parts
and lists the problems below the box; hover over a marked part to see what
is wrong with it. A query with problems is not saved.

While a session to the agent runs, the agent checks the query too, shortly
after you stop typing. In the launch configurations editor, this also works
without a session, with
[Target Access](/configuration/launch-configurations#target-access).
Without either, the line below the query says "Connect to the agent to see
what this query selects"; the link asks to turn on Target Access. A query
the agent refuses is shown like the other problems. The launch
configurations editor shows "Matching contexts" with their number below the
box; open it to list their names and IDs. In the context picker, the first
item tells how many. Contexts without state inside a context that can run,
such as a processor's register groups, are counted but not listed.

For a symbol file, they also tell which of the selected contexts get it.
The agent adds a symbol file only to contexts that have their own memory,
such as processors and the processes of OS awareness. Other contexts, such
as threads, use the symbol files of the context whose memory they use, so
select that context instead. In the launch configurations editor, "Matching
contexts" counts and lists only the contexts that get the file; the context
picker's summary also names the context whose files the others use. A query
that selects nothing, or no context that gets the symbol file, is shown as
a warning that tells why.

Both also suggest what to type next: `*` and `**`, the attributes the agent
compares, such as `HasState=` and `ID=`, the names of the contexts the part
can match, and values such as `true` and `false` for `HasState` and context
IDs for `ID`. Names and IDs that need double quotes get them. For symbol
files and path map rules, only the contexts that **Pick…** lists and the
contexts above them are suggested. Elsewhere, contexts without state inside
a context that can run, such as a processor's register groups, are not
suggested. Contexts come from a running session to the agent, or from the
launch configurations editor's own connection with Target Access. Without
them, only the wildcards and the attributes `ID`, `ParentID`, `ProcessID`,
`Name` and `HasState` are suggested.

- In the context picker, the suggestions are listed below the query. The
  first item uses the query as typed; select a suggestion to put it in the
  query.
- In the launch configurations editor, the suggestions show while you type,
  or with Ctrl+Space, and right after **Use a query** while the box is
  empty. Use the arrow keys and Enter or Tab to put one in the query, or
  Escape to close the list.

## The context picker

While debugging, the commands that need contexts open the same picker. This
is the picker for a new function breakpoint:

![The first step of the context picker](../images/context-picker.png){width=602}

It first offers:

- The current selection, when you edit something that has contexts or a
  query.
- **All contexts**.
- The context that is selected in the Call Stack view.
- **Pick Contexts...**, which shows a checklist of the contexts of the
  session. For function breakpoints, these are the contexts that can run,
  such as processor cores and threads. For symbol files and path map rules,
  these are the contexts with symbols of their own, such as processor cores
  and the processes of OS awareness, but not threads.
- **Context Query...**, which asks for a query.

The checklist and the query have a Back button to the first step.

In the checklist:

- The contexts are sorted by name, after the context selected in the Call
  Stack view.
- Accepting with nothing checked selects all contexts.
- Checked contexts that are not in the current session stay listed, so they
  are not dropped by accident.
- For symbol files and path map rules, you can type a context that is not
  listed and check it: an ID or a name for symbol files, an ID for path map
  rules.

## In the launch configurations editor

In the [launch configurations editor](/configuration/launch-configurations#symbol-files-and-path-map-rules),
the **Applies to** row of a symbol file or path map rule shows the listed
contexts as tags. You can type contexts there, pick them from a checklist,
or write a query instead. The checklist, and the suggestions of names and
values, need a running debug session to the agent, or
[Target Access](/configuration/launch-configurations#target-access).

### Pick contexts

**Pick…** opens a checklist of the contexts of the agent below the row. It
lists the contexts with symbols of their own, such as processor cores and
the processes of OS awareness, but not threads:

![The checklist of contexts below the Applies to row](../images/context-checklist.png){width=565}

- Each row shows the full name of a context and its ID, sorted by name.
  Numbers in names are sorted by value, so `cpu2` comes before `cpu10`.
  The contexts that are tags already are checked.
- Type in the box to show only the contexts whose name has the typed
  characters in the same order, with any characters between them. For
  example, `bc0` shows `board.cpu0`. Case and spaces do not matter. The
  matched characters are marked. The ID is not searched.
- The best matches come first.
- The checkbox left of the box checks or unchecks all contexts shown. The
  badge tells how many contexts are checked.
- Up and Down move in the list, and Space checks the context.
- **OK** or Enter makes the checked contexts the tags. Escape closes the
  checklist without a change.
- Checked contexts that the agent does not have stay in the list, so they
  are not dropped by accident.

### Write a query

**Use a query** replaces the tags with a box for a query. The suggestions
show while you type. For example, type `Name=` and the list offers the
names of the contexts:

![Suggestions for the value of Name in the query box](../images/context-query.png){width=565}

Each name has the ID of the context with that name, or how many contexts
have it. This is a symbol file, so only the contexts that **Pick…** lists
and those above them are suggested: `udevd` is the process. On the target
of the picture, its thread is named `udevd` too, so `Name=udevd` selects two
contexts: the process and its thread. Once the query is complete, the line
below the box tells what it selects, see [Context queries](#context-queries).
