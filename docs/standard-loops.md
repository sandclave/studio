# Standard loops

Build a behavior once, then call it for any message you choose. `run` is the only function in `sandclave:loops/v2` that waits for new messages. A behavior returns control to you after each call. Use one complete example at a time in **Loop**.

## Receiving messages

### `run`

Pass a text handler to receive nonblank user messages. Return a nonblank string, a [turn result](loops-reference.md#turn-failures) or an explicit [skip](#skip). `run` sends the reply once. If you call `session.send` in the same handler you can send two replies.

```ts
// af-prelude-version: 2
import { run, chat } from "sandclave:loops/v2";

const answer = chat();

function loop() {
  run(msg => {
    if (msg.text.trim() === "/ping") return "pong";
    return answer(msg);
  });
}
```

Try this in **Mock scenario → Test draft**. Only the second message calls the model.

```yaml
messages:
  - text: /ping
  - text: Hello
llm:
  - text: Welcome!
expect: [pong, Welcome!]
expect_ops_exact: [llm.chat]
```

For multiple event types, use one object. Return an object from `request` to reply to the caller using the request ID. The other event callbacks own their effects. An unhandled event goes to `fallback`, or is skipped. For an existing inbox, [`dispatch`](composable-helpers.md#dispatch) handles one message with the same rules.

```ts
// af-prelude-version: 2
import { run } from "sandclave:loops/v2";

function loop() {
  run({
    shellResult(msg) {
      session.state.set("lastJob", msg.payload.state);
    },
    text: () => session.state.get<string>("lastJob") ?? "No job yet.",
    request: msg => ({ text: String(msg.payload.text ?? "").toUpperCase() }),
  });
}
```

This needs `session.state`. Test it with a [mock request or shell result](testing.md#test-a-behavior-preset). To call this agent from another one, see [`delegate`](composable-helpers.md#delegate).

### `skip`

Return `skip(reason)` from a text handler to stay silent. The function creates a value. The runner performs the skip when it receives that value. With manual delivery, use `session.skip(reason)` directly.

```ts
// af-prelude-version: 2
import { run, skip, chat } from "sandclave:loops/v2";

const answer = chat();

function loop() {
  run(msg => msg.text.startsWith("/ask ") ? answer(msg) : skip("unaddressed"));
}
```

## Answering questions

### `chat`

`chat()` creates a stateless function. It uses [`turn`](composable-helpers.md#turn) with the agent’s instructions and the latest question. Pass it straight to [`run`](#run) or call it as `answer(msg)` in your own handler.

```ts
// af-prelude-version: 2
import { run, chat } from "sandclave:loops/v2";

function loop() {
  run(chat());
}
```

### `assistant`

`assistant()` adds [scoped history](memory.md). Grant `llm.chat` and `memory` and configure a dialogue store. Set `history` to 1–100 recent turns, default 20. The optional `context` callback receives the instructions, history and question before the token budget is applied. `transform` edits a successful answer before it is stored and returned.

```ts
// af-prelude-version: 2
import { run, assistant } from "sandclave:loops/v2";

const answer = assistant({
  history: 6,
  context(msg, messages) {
    if (!msg.text.startsWith("/brief ")) return messages;
    return [{ role: "system", content: "Use two sentences." }, ...messages];
  },
  transform(_msg, text) {
    return text.trim();
  },
});

function loop() {
  run(msg => {
    if (msg.text === "/help") return "Try /brief followed by a question.";
    return answer(msg);
  });
}
```

A command that returns early bypasses history. By default the assistant saves the successful exchange before delivery, so a failed send may still leave a record. Set `remember: false` to keep reads and take over writes with [`remember`](composable-helpers.md#remember). See [manual delivery](loops.md#adapt-the-same-loop).

## Choose tools for a loop

`chat`, `assistant` and `agent` accept a tool list and a configured model name. Either can be a function of the current message. Register tools once, then select them per message. Replace the model names below with your own. Each choice still requires the appropriate grants.

```ts
// af-prelude-version: 2
import { run, chat } from "sandclave:loops/v2";

const reader = tool.set(["files.read"]);
const answer = chat({
  tools: msg => msg.text.startsWith("/docs ") ? reader : [],
  model: msg => msg.text.startsWith("/docs ") ? "reader" : "default",
  maxToolCalls: 1,
});

function loop() {
  run(answer);
}
```

See [a tested file reader](built-in-loops.md#read-a-file-with-a-built-in-tool), [per-message filtering](composable-helpers.md#filter-tools-per-message) and [tool limits](loops-reference.md#chat-and-turn-options).

## Tasks and research

### `agent`

The task behavior first makes a tool-free [plan](composable-helpers.md#plan), then runs one bounded exchange with the selected tools. A failed plan stops execution. Import it as `agent as taskAgent` if you also need the global `agent.info()`.

```ts
// af-prelude-version: 2
import { run, agent } from "sandclave:loops/v2";

function loop() {
  run(agent());
}
```

### `researcher`

Search the web and answer from the returned titles, HTTP(S) links and snippets. Choose 1–10 results with `count`, default 5. If there are no usable sources, the behavior skips the model call. The behavior appends missing links to the answer. Configure a search provider and grant `net.search` and `llm.chat`. Verify the sources yourself.

```ts
// af-prelude-version: 2
import { run, chat, researcher } from "sandclave:loops/v2";

const answer = chat();
const research = researcher({ count: 3 });

function loop() {
  run(msg => {
    if (msg.text.startsWith("/research ")) {
      const question = msg.text.slice(10).trim();
      return question ? research({ ...msg, text: question }) : "Please add a question.";
    }
    return answer(msg);
  });
}
```

### `reviewer`

Generate a draft and revise it against nonblank criteria. Choose 1–3 passes, default 1. Each adds a model call. A failed step stops the chain. If you already have a draft, use [`review`](composable-helpers.md#review). For a custom sequence, see the [workflow helper](composable-helpers.md#workflow).

```ts
// af-prelude-version: 2
import { run, reviewer } from "sandclave:loops/v2";

function loop() {
  run(reviewer({ criteria: "Keep the dates.", iterations: 2 }));
}
```

## Routing and delegation

### `router`

Match the first word exactly, including the slash, or use `select(msg)` to choose the route. Map each key to a local handler or a fixed contact. The remote worker receives the full text, including the command. Contact errors and timeouts throw. Grant `agent.request` and set `can_contact: [worker]` for this example.

```ts
// af-prelude-version: 2
import { run, router } from "sandclave:loops/v2";

const route = router({
  routes: { "/ask": "agent:worker", "/status": () => "Ready." },
  fallback: () => "Try /ask followed by a question.",
  timeoutSeconds: 10,
});

function loop() {
  run(route);
}
```

### `supervisor`

Contact 1–8 distinct `agent:name` workers in order, then ask the model to combine their replies. `timeoutSeconds` is per worker, 1–60 seconds, default 10. Grant `agent.request`, allow the contacts and configure `llm.chat`. An exception, `ok: false` or missing text stops the chain. Earlier workers may already have acted. To keep partial results, [handle errors separately](composable-helpers.md#batch).

```ts
// af-prelude-version: 2
import { run, supervisor } from "sandclave:loops/v2";

function loop() {
  run(supervisor({ workers: ["agent:writer", "agent:editor"] }));
}
```

## Timers and monitoring

### `schedule`

Register a named timer once inside `loop()`. Use a distinct stable ID for each task, matching `/^[a-zA-Z0-9._:-]{1,96}$/`. On hot reload, registering the same ID replaces its previous timer in this session. Set the interval in seconds (minimum 0.1) or pass a scheduler cron expression. Give `run` or `dispatch` the returned schedule, or an array of schedules. This requires `scheduler` and `session.state`. Choose a persistent agent for unattended runs.

### `monitor`

Create a timer callback that tracks the first web search result. Grant `net.search`. Empty or unchanged results are ignored. If you supply both `channel` and `replyTo`, grant `channel.push` to send a notification on the first result and each change. A failure between notification and recording state can cause duplicates.

```ts
// af-prelude-version: 2
import { run, schedule, monitor } from "sandclave:loops/v2";

function loop() {
  const releases = schedule("releases", "*/15 * * * *", monitor({ query: "Sandclave releases" }));
  const counter = schedule("hourly", 3600, () => {
    session.state.set("ticks", (session.state.get<number>("ticks") ?? 0) + 1);
  });
  run({
    timer: [releases, counter],
    text: () => String(session.state.get<number>("ticks") ?? 0),
  });
}
```

In **Mock scenario**, test the two timers in order. The mock scheduler assigns `scenario-timer-1`, `scenario-timer-2` and so on by registration order. `type: timer` defaults to the first timer. To select another one, set `payload.timer_id` to its mock ID. The name `hourly` identifies the task in your code. The mock delivers ticks immediately.

```yaml
messages:
  - type: timer
  - text: How many hourly ticks?
  - type: timer
    payload: { timer_id: scenario-timer-2 }
  - text: How many hourly ticks?
ops:
  search.web: '{"ok":true,"results":[{"title":"Release","url":"https://example.org/releases"}]}'
expect: ["0", "1"]
expect_ops: [scheduler.cron, scheduler.every, search.web]
```
