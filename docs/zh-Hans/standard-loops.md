# 标准循环

先创建行为，再按需传入消息。`sandclave:loops/v2` 中只有 `run` 会等待新消息。行为处理完一条消息后就返回。在**循环**中一次试用一个完整示例。

## 接收消息

### `run`

传入文本处理函数来接收非空用户文本。返回非空字符串、[问答结果](loops-reference.md#turn-failures)或明确[跳过](#skip)。`run` 会发送一次回复。在同一个处理函数中再调用 `session.send` 可能导致重复发送。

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

在**模拟场景**中填入以下内容，再点击**测试草稿**。只有第二条消息会调用模型。

```yaml
messages:
  - text: /ping
  - text: Hello
llm:
  - text: Welcome!
expect: [pong, Welcome!]
expect_ops_exact: [llm.chat]
```

要处理多种事件，请传入一个对象。`request` 返回对象，运行时按请求 ID 回复调用方。其他事件的回调自行处理副作用。未处理事件交给 `fallback`，若未设置则跳过。如果已有收件循环，可用 [`dispatch`](composable-helpers.md#dispatch) 以相同规则处理一条消息。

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

该示例需要 `session.state`。可用[模拟请求或任务结果](testing.md#test-a-behavior-preset)测试。其他智能体的调用方法见 [`delegate`](composable-helpers.md#delegate)。

### `skip`

文本处理函数可返回 `skip(reason)` 来保持沉默。它会创建一个返回值，收件循环收到该值后才执行跳过操作。如果自己控制发送，可直接调用 `session.skip(reason)`。

```ts
// af-prelude-version: 2
import { run, skip, chat } from "sandclave:loops/v2";

const answer = chat();

function loop() {
  run(msg => msg.text.startsWith("/ask ") ? answer(msg) : skip("unaddressed"));
}
```

## 回答问题

### `chat`

`chat()` 创建无状态函数。它通过 [`turn`](composable-helpers.md#turn) 发送智能体指令与最新的问题。既可以直接传给 [`run`](#run)，也可以在自定义处理函数中调用 `answer(msg)`。

```ts
// af-prelude-version: 2
import { run, chat } from "sandclave:loops/v2";

function loop() {
  run(chat());
}
```

### `assistant`

`assistant()` 会带上[分区历史](memory.md)。请授予 `llm.chat` 和 `memory` 并配置对话存储。`history` 可设为 1–100 轮，默认 20 轮。可选的 `context` 回调在应用令牌预算前收到指令、历史与当前问题。`transform` 可在保存并返回成功回复之前修改其内容。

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

直接返回的命令不读写对话历史。助手默认在发送前保存成功生成的问答，即使发送失败也可能留下记录。设置 `remember: false` 可保留历史读取，改用 [`remember`](composable-helpers.md#remember) 写入。参见[手动发送](loops.md#adapt-the-same-loop)。

## 为循环选择工具

`chat`、`assistant` 和 `agent` 可接收工具列表和已配置的模型名，两者均可按当前消息动态选择。先注册工具，再按消息选择。请将下方的模型名替换为实际配置，每项选择仍须具备相应权限。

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

参见[文件读取测试](built-in-loops.md#read-a-file-with-a-built-in-tool)、[按消息筛选工具](composable-helpers.md#filter-tools-per-message)和[工具限制](loops-reference.md#chat-and-turn-options)。

## 任务和研究

### `agent`

任务行为先生成不使用工具的[计划](composable-helpers.md#plan)，再使用已选工具执行一次有上限的交互。规划失败时停止执行。若还需调用全局的 `agent.info()`，请使用别名 `agent as taskAgent` 导入。

```ts
// af-prelude-version: 2
import { run, agent } from "sandclave:loops/v2";

function loop() {
  run(agent());
}
```

### `researcher`

根据网页搜索返回的标题、HTTP(S) 链接和摘要回答。`count` 可选 1–10 条，默认 5 条。没有可用来源时会跳过模型调用。回答中遗漏的链接会附在末尾。请配置搜索服务，授予 `net.search` 和 `llm.chat`，并自行核对来源。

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

先生成草稿，再按非空审阅标准修改。修改次数为 1–3，默认 1 次，每次增加一次模型调用。任一步失败即停止。若已有草稿，可直接调用 [`review`](composable-helpers.md#review)。要自定义步骤，请参见[工作流函数](composable-helpers.md#workflow)。

```ts
// af-prelude-version: 2
import { run, reviewer } from "sandclave:loops/v2";

function loop() {
  run(reviewer({ criteria: "Keep the dates.", iterations: 2 }));
}
```

## 路由与委派

### `router`

默认按首词精确匹配，包括斜杠。也可用 `select(msg)` 选出路由键。每个键指向本地处理函数或固定联系人。远端工作智能体会收到含命令的完整文本。联系人错误和超时会抛出异常。本例需授予 `agent.request` 并设置 `can_contact: [worker]`。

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

按顺序请求 1–8 个不同的 `agent:name` 工作智能体，再交给模型汇总。`timeoutSeconds` 为每个请求的时限，可设 1–60 秒，默认 10 秒。请授予 `agent.request`、允许联系这些智能体并配置 `llm.chat`。如果发生异常、收到 `ok: false` 或缺少文本，后续步骤停止。先前的工作智能体可能已经执行了操作。若需部分结果，请[分别处理错误](composable-helpers.md#batch)。

```ts
// af-prelude-version: 2
import { run, supervisor } from "sandclave:loops/v2";

function loop() {
  run(supervisor({ workers: ["agent:writer", "agent:editor"] }));
}
```

## 定时和监控

### `schedule`

在 `loop()` 内为每个任务注册一次命名定时器。不同任务使用不同的固定 ID，须匹配 `/^[a-zA-Z0-9._:-]{1,96}$/`。热重载后再次注册相同 ID 会替换本会话中之前的定时器。间隔以秒计（至少 0.1），也可用调度器支持的 cron 表达式。将返回的定时器或定时器数组交给 `run` 或 `dispatch`。需要 `scheduler` 和 `session.state` 权限。无人值守时请选择常驻智能体。

### `monitor`

创建一个跟踪首条网页搜索结果的定时回调。请授予 `net.search`。结果为空或未发生变化时会跳过。同时指定 `channel` 和 `replyTo` 时，请授予 `channel.push` 以便在首次获得结果和每次变化时发送通知。若发送后记录状态失败，可能出现重复通知。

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

在**模拟场景**中依次测试两个定时器。模拟调度器按注册顺序分配 `scenario-timer-1`、`scenario-timer-2` 等 ID。`type: timer` 默认触发第一个，使用 `payload.timer_id` 选择其他定时器。这里传的是模拟 ID，和代码中的任务名 `hourly` 有区别。事件立即投递，不会等待实际时间。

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
