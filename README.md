# Secretariat

> **A standing organization with exactly one decision-maker.**
> Not an agent framework — an **organization protocol** with a reference implementation.

这是一次 **AI 领域的组织形态学实践**：把人类位面的「秘书处」这一现代组织形态，在 AI 位面实现出来。
它不是"编排多个 agent"，而是**给唯一那个负责判断的 agent 配一个组织**——谁签字、什么算完成、没人叫的时候要不要动。
它也是 **[DeepSeek super-agent](https://github.com/deepseek-ai/dsh-superagent-prototype)** 思路的一种实现。
已于真实项目持续运行 **三个多月**。

**Secretariat**（秘书处）把"一个人类组织怎么运转"写成可执行的状态机：只有**一个**秘书长负责判断、调度与验收；其余全部是可被派单的执行体；**所有进展只有落进同一块任务板才算发生**。

它不是"又一个多 agent 编排框架"。它假设你已经有一个能被命令行叫醒的 agent，然后回答框架不回答的那些问题：

- 谁有**验收权**？（不是"谁做完了"，是"谁签字"）
- 什么算**交付**，什么算**闭环**？（二者之间隔着"用户知道了"）
- 一张卡卡住时，**冻结多大范围**？（一个请示不许冻掉整条业务线）
- **没人叫的时候**要不要动？（要，但不是靠加钟）

---

姊妹项目 [revo](https://github.com/shyringo/revo) 从同一问题出发，但把"单会话里活到底"作为前提。

## 30 秒看懂

```bash
node scripts/init.mjs      # 在 ~/.secretariat 建一块示例板 + 渲染
node scripts/tick.mjs      # 跑一轮钟：巡检 → 判决"值不值得叫醒"
```

三样东西，别的一概没有：

| 件 | 是什么 | 为什么必须有 |
|---|---|---|
| **一块板** `state/board.json` | 四个状态 `decide / todo / doing / done` + 五个标记 | 唯一真相源。会话里说过的话不算发生 |
| **一条队列** `state/events/events.jsonl` | append-only、幂等、≤1.5KB | 执行体与决策中枢之间**唯一**的通道 |
| **一只钟** `scripts/tick.mjs` | 确定性巡检，**不调用模型** | 自动推进的本质只是"把唯一的判断者叫醒" |

## 三条不变量（其余都是推论）

1. **唯一真相源**：进展只有写进板子才算发生；状态必须可证伪（`doing` ⇒ 必须有活证据）。
2. **交付 ≠ 验收**：执行体只能写 `delivered`，决策中枢才能写 `done`。`exit=0` 不构成证据。
3. **`decide` 只冻结它自己那一格**：父卡由子卡聚合，"有 decide 但还有 doing ⇒ 父仍是 doing"。

## 为什么它比 `orchestrator / worker / tool` 更贴 super-agent 的思想

本文所说的 super-agent，指 **[DeepSeek 提出的 super-agent 形态](https://github.com/deepseek-ai/dsh-superagent-prototype)**：一个能长期在线、自己决定要不要动的智能体，而不是被上层编排器调度的一步。

`orchestrator` 描述**拓扑**（谁调谁）；"秘书长"描述**责任**（谁负责判断、谁负责验收、什么算完成）。

拓扑可以随便改，责任不能含糊——而含糊的责任，正是 agent 系统在真正重要的事情上翻车的实际原因。
**这个名字本身就是一次有效的设计**：它让模型天然理解"我是那个签字的人，签字前必须看产物"，而不是"我把任务发出去就算完成"。

完整论证（含九条可核对的条文证据）见 [`docs/METAPHOR.md`](docs/METAPHOR.md)。

## 文档

| 文件 | 内容 |
|---|---|
| [`docs/PHILOSOPHY.md`](docs/PHILOSOPHY.md) | 六条铁律 + 注意力预算 + 权限边界 |
| [`docs/BOARD-MODEL.md`](docs/BOARD-MODEL.md) | **核心技术贡献**：状态语义 / 标记 / 父子聚合 / 验收权 / 与钟的齿轮 |
| [`docs/AUTONOMY.md`](docs/AUTONOMY.md) | 自治机制：钟少而稳、去重、冷却、叫醒的双向验证、"没人叫也要动" |
| [`docs/ORGANIZATION.md`](docs/ORGANIZATION.md) | 组织法：一个"秘书"的五要素、事项台账、多轴召回、抽考验收 |
| [`docs/DISPATCH-CONTRACT.md`](docs/DISPATCH-CONTRACT.md) | 派单契约：一次性执行体怎么写才不撒谎 |
| [`docs/METAPHOR.md`](docs/METAPHOR.md) | 命名即设计：为什么隐喻是行为约束 |
| [`docs/ROLES.md`](docs/ROLES.md) | 角色卡模板（部署方自己填） |
| [`docs/PUBLISHING.md`](docs/PUBLISHING.md) | 哪些内容能公开、哪些不能——可复用的判定口径 |

## 结构

```
core/       状态机 / 事件队列 / 存活判据 / 钟 / 渲染 / CLI（零依赖）
scripts/    init.mjs · tick.mjs · secretariat.mjs（入口）
examples/   虚构示例板与事件流（可从零复制成自己的）
test/       smoke.mjs：init → render → tick → 断言
```

## 接入你自己的 agent

钟不绑定任何 runtime。设一个环境变量就行：

```bash
export SECRETARIAT_WAKE_CMD='your-agent-cli --session /path/to/session -p'
node scripts/tick.mjs --wake        # 判决为 hot 时会把理由作为 argv[1] 传给你的命令
```

没有这个变量时，钟只**判决**、不叫醒（并明确这么写）。这是刻意设计：**"叫了"和"叫醒了"是两件事**，所以叫醒命令的退出码会被回执，失败会记一条 `clock.wake` warn（见 `docs/AUTONOMY.md` 的"双向验证"）。

## 设计选择（也是拒绝清单）

- **不提供**多租户、鉴权、云端同步。它假设单用户、本地文件系统、一个可信的操作者。
- **不提供**模型抽象层。它不管你用哪个模型，只管"谁有权改状态"。
- **不收集**遥测。仓库里没有任何传出网络请求的代码。

## Prior art & attribution

本项目受公开的多 agent 协作、human-in-the-loop 审批流、事件溯源（event sourcing）等思想影响。
本仓库的**独立贡献**是这几条具体规则的组合与实现：

1. 四状态 + 五标记的**正交拆分**（状态是机器要决策的旋钮，标记是人要看的属性）；
2. **父子聚合表**，特别是"`decide` 只冻结自己那一格"；
3. **验收权唯一**，并把它落成两个不同的命令（`deliver` / `accept`）；
4. **存活判据唯一实现**（假进度检测）；
5. **交付 ≠ 闭环**的可检测化（`done` 卡里出现"等拍板"却没有 `decide` 卡 ⇒ 告警）。

## License

MIT。见 `LICENSE`。
