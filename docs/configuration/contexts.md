# Selecting contexts

A context is a part of the target that the agent debugs, such as a processor
core or, with OS awareness, a process or a thread.
[Symbol files](/configuration/symbol-files),
[path map rules](/configuration/path-mapping) and
[function breakpoints](/debugging/breakpoints#limit-a-function-breakpoint-to-selected-contexts)
apply to all contexts unless you select some of them. All three select
contexts in the same way.

## Ways to select contexts

- **All contexts** is the default.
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

The context picker checks a query as you type it. When you stop typing for
five seconds, or press Enter, the problems show. The context picker shows
the first problem at the top of its list. A query with problems is not
saved.

While a session to the agent runs, the agent checks the query too, shortly
after you stop typing. A query the agent refuses is shown like the other
problems. In the context picker, the first item tells how many contexts
the query selects.

For a symbol file, it also tells which of the selected contexts get it.
The agent adds a symbol file only to contexts that have their own memory,
such as processors and the processes of OS awareness. Other contexts, such
as threads, use the symbol files of the context whose memory they use, so
select that context instead. The context picker's summary also names the
context whose files the others use.

The context picker also suggests what to type next: `*` and `**`, the
attributes the agent compares, such as `HasState=` and `ID=`, the names of
the contexts the part can match, and values such as `true` and `false` for
`HasState` and context IDs for `ID`. Names and IDs that need double quotes
get them. For symbol files and path map rules, only the contexts that
**Pick Contexts...** lists and the contexts above them are suggested.
Elsewhere, contexts without state inside a context that can run, such as a
processor's register groups, are not suggested. Contexts come from a
running session to the agent. Without one, only the wildcards and the
attributes `ID`, `ParentID`, `ProcessID`, `Name` and `HasState` are
suggested.

The suggestions are listed below the query. The first item uses the query
as typed; select a suggestion to put it in the query.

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

The [launch configurations editor](/configuration/launch-configurations#symbol-files-and-path-map-tables)
has a **Contexts** column with the same choices.
