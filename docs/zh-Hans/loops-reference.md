# 循环 API

在这里查找 `sandclave:loops/v2` 的选项、返回值和失败原因。可运行的示例见[编写循环](loops.md)。`llm.chat` 和 `session.send` 等宿主调用见[操作](ops-reference.md)。

## 标准循环包（`sandclave:loops/v2`）

使用具名导入。[`run`](standard-loops.md#run) 负责收发消息，[行为](standard-loops.md)每次调用处理一条消息，[辅助函数](composable-helpers.md)各自完成一个步骤。所有回调都同步执行。参见[类型声明](../ts/standard_loops.d.ts)。

### 对话和轮次选项

`turn(input, options?)` 接受 `LoopOptions`。`chat`、`assistant` 和 `agent` 支持相同选项，也允许传入函数，按消息选择 `tools` 和 `model`。每条消息对每个选择函数调用一次。任务智能体在规划与执行时使用同一选定模型，仅执行阶段使用工具。

| `LoopOptions` 字段 | 类型 | 默认值 | 范围 / 说明 |
| --- | --- | --- | --- |
| `model` | 已配置的模型名称 | 智能体默认模型 | 非空字符串 |
| `modelAttempts` | `number` | `1` | `1..3`。仅在模型调用抛出异常时重试该次调用，不会重放工具 |
| `tools` | 名称或 `ToolSpec`，可以混用 | `[]` | 在 `tools.list()` 中每项须精确匹配 `1` 个工具 |
| `maxToolRounds` | `number` | `3` | `1..8` |
| `maxToolCalls` | `number` | `8` | `1..32` |

- **输入** — 传入字符串会自动带上智能体指令。传 `ChatMessage[]` 时，请自行提供完整上下文和当前问题，按 ID 配对过去的工具调用和结果。`turn` 不修改数组，也不会重新执行历史调用。
- **选择工具** — `tools` 接受 `readonly (string | ToolSpec)[]`。传入规格时，按 `function.name` 选择工具。运行时使用当前可见的定义和处理函数。请单独[注册处理函数](standard-tools.md#start-with-one-tool)。空名称、无效条目或重复名称会触发异常。
- **查找工具** — 省略 `tools` 或传 `[]` 会跳过查找。非空列表每轮会额外查找一次，即使[代码已调用 `tools.list()`](composable-helpers.md#filter-tools-per-message)。
- **上限** — 一轮可包含多个按顺序执行的调用。`maxToolCalls` 限制所有轮次合计的调用次数。模型仍可在不使用工具的情况下生成最后的答案。单个工具结果序列化为 UTF-8 后最多 16 KiB，合计最多 64 KiB。

### 问答失败

`TurnResult` 始终包含 `rounds` 和 `calls`。`ok` 为真时读取 `text`，否则查看 `reason`。在 `run` 中返回失败结果会发送一次通用提示，发送失败不会重试。无效参数和处理函数异常仍可能抛出错误。

| `TurnFailure` 原因 | 含义 |
| --- | --- |
| `"tool_unavailable"` | 请求的工具在 `tools.list()` 中缺失或重复 |
| `"invalid_call"` | 模型发起了未请求的工具调用或参数格式无效 |
| `"tool_failed"` | `tools.run` 失败、抛出异常或结果不可用，包括单条超过 `16 KiB` 或累计超过 `64 KiB` |
| `"limit_reached"` | 模型请求的调用超出 `maxToolRounds` 或 `maxToolCalls` |
| `"model_failed"` | `llm.chat` 调用失败 |
| `"empty_response"` | 模型既未返回文本也未发起工具调用 |
| `"worker_failed"` | 协调智能体未能得到有效的工作回复 |

## 可调用的行为

创建一次行为后，可传给 `run`、在分支中调用，或从[自定义收件循环](loops.md#adapt-the-same-loop)调用。每个行为返回 `TurnResult`。路由函数还可以返回所选处理函数给出的文本或跳过标记。

| 工厂函数 | 选项 | 单次调用 |
| --- | --- | --- |
| [`chat`](standard-loops.md#chat) | `BehaviorOptions` | 独立问答 |
| [`assistant`](standard-loops.md#assistant) | `AssistantOptions` | 读取分区历史并回答，默认保存 |
| [`agent`](standard-loops.md#agent) | `BehaviorOptions` | 先规划再执行 |
| [`researcher`](standard-loops.md#researcher) | `count`（1–10，默认 5）| 搜索、根据摘要回答并附来源链接 |
| [`reviewer`](standard-loops.md#reviewer) | `criteria`、`iterations`（1–3，默认 1）| 起草并修改 |
| [`supervisor`](standard-loops.md#supervisor) | `workers`（1–8）、`timeoutSeconds`（每个工作智能体 1–60 秒，默认 10）| 依次请求并汇总回复 |
| [`router`](standard-loops.md#router) | `routes`、`fallback`，可选 `select` 和 `timeoutSeconds` | 按规则选择本地函数或获准联系的智能体 |

### 对话历史

`AssistantOptions` 增加 `history`（1–100 轮，默认 20）、`context(msg, messages)`、`transform(msg, text)` 和 `remember`（默认 true）。助手合并指令、历史和当前输入，调用上下文编辑函数，再根据令牌预算裁剪。修改后的回复必须非空，默认在发送之前保存。关闭自动写入后，可自行决定何时调用 [`remember`](composable-helpers.md#remember)。分区由会话、渠道、发送者、用户和成员身份标识确定。调整输入时请保留这些字段。

## 投递与事件

`run(handler)` 接收非空用户文本。通过 `run({ text, request, timer, cron, boot, shellResult, fallback })` 可从同一个收件箱处理多类事件。[`dispatch(msg, handlers)`](composable-helpers.md#dispatch) 处理一条已收到的事件并负责回复。`text` 返回回复或 [`skip(reason)`](standard-loops.md#skip)。`request` 返回关联智能体请求的回复载荷。其他回调自行处理副作用。[命名定时器](standard-loops.md#schedule) 应交给 `timer`，即使间隔采用 cron 表达式也是如此。

```ts
// af-prelude-version: 2
import { assistant, run, skip } from "sandclave:loops/v2";

const answer = assistant({ history: 8 });

function loop() {
  run({
    text: msg => msg.text.startsWith("/mute") ? skip("muted") : answer(msg),
    request: req => ({ text: String(req.payload.text ?? "").trim() }),
  });
}
```

## 迁移已有循环

请同时更新 Studio 与运行时。旧版循环包已移除。保留 `// af-prelude-version: 2`，从 `sandclave:loops/v2` 逐个具名导入函数。可继续使用原有的 `session.inbox()` 循环。迁移前后用同一组场景比较回复、工具调用和保存的历史。

- 文本与事件处理统一使用 `run`。工作智能体使用 `run({ request: handler })`。
- 创建 `const answer = assistant(options)`。每条消息都要处理时用 `run(answer)`，只处理某个分支时调用 `answer(msg)`。对 `agent`、`researcher`、`supervisor`、`reviewer` 和 `router` 也可采用同样的写法。
- 在手动循环中，请在 `dispatch(msg, answer)` 和自行发送 `answer(msg)` 的结果之间选择一种。两者同时使用会重复处理消息。
- 每个定时器使用不同名称，在 `loop()` 内注册一次并交给 `timer`。例如 `run({ timer: schedule("feed", 900, monitor({ query: "Sandclave releases" })) })`。
