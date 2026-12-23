# Composable helpers

Keep [`run`](standard-loops.md#run) in charge of receiving messages and sending replies. Inside it, use a helper for the part that changes. Here the same assistant can answer a command, take a one-off question or continue the conversation.

## Commands and conversation

```ts
// af-prelude-version: 2
import { run, assistant, turn } from "sandclave:loops/v2";

const answer = assistant({ history: 6 });

function loop() {
  run(msg => {
    const text = msg.text.trim();
    if (text === "/help") return "Use /once for a standalone question.";
    if (/^\/once(?:\s|$)/.test(text)) {
      const question = text.slice(5).trim();
      return question ? turn(question) : "Please add a question.";
    }
    return answer(msg);
  });
}
```

Try `/help` first. It works locally. Send `/once What is Git?` for a single model answer. Send `My project is Juniper` and then `What is my project?` to exercise history. The last two messages need a dialogue store and `memory`. All model paths need `llm.chat`. Trace capture has separate settings.

### `turn`

Use `turn(msg.text, options)` for the same independent answer as [`chat`](standard-loops.md#chat). A string includes the agent’s instructions. An array supplies the complete conversation, so include your own system message if needed. `turn` leaves the input unchanged and returns a `TurnResult` without sending or saving it.

Return the result directly to let `run` send the answer or a generic failure message. To write your own fallback, check `ok` first.

```ts
// af-prelude-version: 2
import { run, turn } from "sandclave:loops/v2";

function loop() {
  run(msg => {
    const answer = turn(msg.text);
    if (answer.ok) return answer.text;
    if (answer.reason === "empty_response") return "Could you rephrase that?";
    return "I couldn't answer this time.";
  });
}
```

Both outcomes report `rounds` and `calls`. Invalid options and some host operations throw exceptions. See [failure reasons](loops-reference.md#turn-failures) and [handling exceptions](loop-recipes.md#catch-failures-per-turn).

## Filter tools per message

For a fixed selection, [register the tools once](standard-tools.md#start-with-one-tool) and pass the names. To offer **every visible tool**, including custom tools, you can return `turn(msg.text, { tools: tools.list(), maxToolCalls: 2 })`. The limit covers two calls in total, even across several rounds. It leaves the entire list available to the model.

To control which tools the model sees, filter the `ToolSpec[]` inside the handler. Here `/docs` allows a read. The directory listing stays hidden from the model on every branch.

```ts
// af-prelude-version: 2
import { run, turn } from "sandclave:loops/v2";

tool.use("files", { only: ["list", "read"], fixed: { workspace: "app" } });

function loop() {
  run(msg => {
    if (!msg.text.startsWith("/docs ")) return turn(msg.text);

    const readers = tools.list().filter(spec => spec.function.name === "files_read");
    if (!readers.length) return "File reading is unavailable.";
    return turn(msg.text, { tools: readers, maxToolCalls: 1 });
  });
}
```

`tools.list()` runs inside the loop. Each entry has `type: "function"` and a nested `function.name`. The empty-selection check gives a direct reply when the reader is hidden. Without that check, `tools: []` would run a tool-free model turn. An exception from your own `tools.list()` call propagates to your handler.

Try this **Mock scenario**. The first message skips discovery. The second gets its answer from the file.

```yaml
messages:
  - text: Hello
  - text: /docs What is the release name in README.md?
llm:
  - match: Hello
    text: Hi!
  - match: Juniper
    text: The release is Juniper.
  - tool_calls:
      - id: read1
        name: files_read
        args: { path: README.md }
ops:
  files.read: '{"ok":true,"content":"Release name = Juniper","truncated":false}'
expect: ["Hi!", "The release is Juniper."]
expect_ops_exact: [llm.chat, tools.list, tools.list, llm.chat, files.read, llm.chat]
```

**Why two list operations?** The handler selects names from the first list. The turn checks those names against the latest visible definitions before calling the model. Dynamic factories can run on both calls. To use a fixed reader with one lookup, register it with `tool.set` and pass the returned list as in the [built-in example](built-in-loops.md#read-a-file-with-a-built-in-tool).

You can mix names and specs. For example, `tools: [...readers, "files_list"]` adds listing to this branch when both tools are visible. Each name must appear only once. For a reusable [`assistant`](standard-loops.md#assistant), supply `tools(msg)` and return the selection for that message.

## Scoped memory

These four helpers require `memory` and a [dialogue store](memory.md). They use the same partition as `assistant`, derived from the session, channel, sender, user and membership identifiers. Pass the original user message so that identity stays intact.

### `history`

`history(msg, limit?) → ChatMessage[]` reads the user and assistant messages from recent turns. The limit counts turns, from 1 to 100, default 20. A turn can contain multiple messages. Tool transcripts are excluded.

### `recall`

`recall(msg, limit?) → TurnHit[]` searches the same partition using `msg.text`. Each hit includes `turn` and `key` and may include a score. The default is 6 hits, range 1–20. Use a searchable store and handle an empty result.

```ts
// af-prelude-version: 2
import { run, history, recall } from "sandclave:loops/v2";

function loop() {
  run(msg => {
    if (msg.text === "/recent") {
      return "Recent messages: " + history(msg, 3).length;
    }
    const hits = recall(msg, 3);
    return hits.length ? "Matching turns: " + hits.length : "No matches.";
  });
}
```

This example only reads. Run it against a thread with saved turns. A new thread can legitimately return zero for both queries.

### `context`

`context(msg, limit?) → ChatMessage[]` combines effective instructions, recent dialogue and the current user text, then applies the history token budget. The turn limit is the same as `history`. Pass the array directly to `turn` to avoid repeating the current message.

### `remember`

`remember(msg, text) → TurnRecord` stores the user text and final nonblank reply using the message ID. Use it when you control which answer deserves to be saved. If the handler already saves replies, set `remember: false` on the assistant to avoid saving twice.

### Save only the revised answer

```ts
// af-prelude-version: 2
import { run, turn, context, evaluate, remember } from "sandclave:loops/v2";

function loop() {
  run(msg => {
    const draft = turn(context(msg, 6));
    if (!draft.ok) return draft;
    const final = evaluate(draft.text, "Use short sentences. Keep all dates.");
    if (final.ok) remember(msg, final.text);
    return final;
  });
}
```

The draft stays out of dialogue history. A failed model step skips the write. The write happens before delivery, so a failed send can still leave a saved exchange.

## Planning and execution

### `plan`

`plan(goal) → TurnResult` requests a short plan in one tool-free model call. Use it to preview an approach without executing the proposed actions.

```ts
// af-prelude-version: 2
import { run, agent, plan } from "sandclave:loops/v2";

const performTask = agent();

function loop() {
  run(msg => {
    const text = msg.text.trim();
    if (/^\/plan(?:\s|$)/.test(text)) {
      const goal = text.slice(5).trim();
      return goal ? plan(goal) : "Please add a goal.";
    }
    return performTask(msg);
  });
}
```

Send `/plan Write release notes` to preview a plan. Send `Write release notes` to plan and execute. The second message starts a fresh plan. If a specific plan needs approval, store it explicitly and check approval before taking action.

For the same plan and execution on every message, use [`agent`](standard-loops.md#agent).

## Writing and revision

### `evaluate`

`evaluate(draft, criteria) → TurnResult` asks the model to revise an existing draft once. On success, `text` holds the revised draft. For example, `evaluate(draft, "Keep the dates.")` asks for new wording while retaining dates.

### `review`

`review(draft, criteria, iterations?) → TurnResult` feeds each revision into the next pass. Choose 1–3 passes, default 1. The first failed result stops the process. [`reviewer`](standard-loops.md#reviewer) also generates the initial draft.

### `workflow`

`workflow(input, steps) → TurnResult` passes text through 1–16 sequential steps. A prompt string starts a model turn with the previous value. A callback can return nonblank text or a `TurnResult`. A failed result stops the chain, while exceptions propagate. Each model step has its own tool limits.

### `retry`

`retry(input, attempts?) → TurnResult` retries a tool-free model turn only for `model_failed`. The limit includes the first attempt, default 2, range 1–3. An empty reply ends the operation immediately. Keep writes, worker requests and other effects outside retry logic.

### Draft, revise and format a headline

```ts
// af-prelude-version: 2
import { run, workflow, retry, review } from "sandclave:loops/v2";

function loop() {
  run(msg => workflow(msg.text, [
    topic => retry("Write a headline for " + topic, 2),
    draft => review(draft, "Use at most five words.", 1),
    headline => headline.trim().toUpperCase(),
  ]));
}
```

The first two steps need `llm.chat`. Formatting runs locally. Paste this into **Mock scenario** and choose **Test draft**. On the successful path, expect two model calls and one uppercase reply.

```yaml
messages:
  - text: the winter release
llm:
  - match: "Use at most five words."
    text: "Winter release arrives"
  - text: "Our new winter release is here"
expect: ["WINTER RELEASE ARRIVES"]
expect_ops_exact: [llm.chat, llm.chat]
```

## Delegating work

### `delegate`

`delegate(address, payload, timeoutSeconds?) → Record<string, unknown>` sends one request and returns its reply payload. The default timeout is 30 seconds. Grant `agent.request` and allow the destination in `can_contact`. Contact and timeout errors throw. Validate the reply before using it.

### `batch`

`batch(items, process) → R[]` calls `process(item, index)` sequentially for up to 32 items and returns results in input order. An exception stops the batch. A returned failure object is an ordinary array element.

### Keep partial results when a worker times out

```ts
// af-prelude-version: 2
import { run, batch, delegate } from "sandclave:loops/v2";

function loop() {
  run(msg => {
    const reports = batch(["agent:writer", "agent:editor"], address => {
      try {
        const reply = delegate(address, { text: msg.text }, 5);
        if (reply.ok !== false && typeof reply.text === "string" && reply.text.trim()) {
          return address + " — " + reply.text;
        }
      } catch {
        // A timed-out worker may already have acted.
      }
      return address + " — unavailable";
    });
    return reports.join("\n");
  });
}
```

This example allows five seconds per worker and returns a status line for each one. Catching failures inside the callback keeps the second request independent of the first. Use [`supervisor`](standard-loops.md#supervisor) when you need a model to combine successful replies.

Use [`run({ request })`](standard-loops.md#run) on the receiving side. A worker responds to a request with a payload. The caller decides what the user sees.

## Routing and delivery

### `dispatch`

`dispatch(msg, handlers) → void` handles one event you already received. It sends the text handler’s reply, correlates a request handler’s payload with its request ID, and skips unhandled events without a fallback. Other callbacks handle their own effects.

### Mix local commands and worker requests

```ts
// af-prelude-version: 2
import { dispatch, router } from "sandclave:loops/v2";

function loop() {
  while (true) {
    const msg = session.inbox();
    dispatch(msg, {
      text: router({
        routes: { "/status": () => "Ready." },
        fallback: () => "Try /status.",
      }),
      request: () => ({ text: "Ready." }),
    });
  }
}
```

Here `router` selects the reply and `dispatch` sends it. To let the library read the inbox too, pass the same handlers to [`run`](standard-loops.md#run). Use [mock requests and timer events](testing.md#test-a-behavior-preset) to test each branch.
See [`router`](standard-loops.md#router) for routing by first word and remote contacts.

## Inbox types

### `isText`

Narrows a user message to one with nonblank text. Pass the narrowed message to any [text behavior](standard-loops.md#assistant). To handle attachments without text, inspect the original message separately.

### `isRequest`

Checks for an agent request with a request ID and payload. Call `agent.reply` with that ID when you handle delivery yourself. A plain message from an agent can lack a request ID.

### `isShellResult`

Narrows a background shell completion to a message with a job payload. A completed job can have a nonzero exit code. This example records the status and uses [`dispatch`](#dispatch) for text replies.

```ts
// af-prelude-version: 2
import { chat, dispatch, isText, isRequest, isShellResult } from "sandclave:loops/v2";

const answer = chat();

function loop() {
  while (true) {
    const msg = session.inbox();
    if (isShellResult(msg)) {
      session.state.set("latest", msg.payload.state);
    } else if (isRequest(msg)) {
      agent.reply(msg.provenance.request_id, { state: session.state.get("latest") ?? "unknown" });
    } else if (isText(msg)) {
      dispatch(msg, answer);
    } else {
      session.skip("unhandled");
    }
  }
}
```
