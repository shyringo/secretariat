# MODEL-CALL-LEDGER —— 模型调用台账：任何调模型的路径都必须留痕

> 起因（真实教训）：一个自检脚本每天用 `pi -p "OK" --no-session` 校验"扩展还能加载"，
> 本地不留任何记录——会话里看不见、板上看不见、巡检也看不见。**只有查账单才发现**。
> 这就是"有成本的事情没留证据"的标准形态。

## 三条原则

1. **能确定性判断的（文件变没变、md5 对不对、进程活没活）→ 用代码做，不调模型。**
2. **需要判断的（要不要提醒、该不该派单、怎么措辞、要不要拆单）→ 交给模型/秘书**，不要堆死脚本。
3. **两者都要留痕**：代码判断写事件，模型调用写 `model.call` + 台账。

> 这本账**不是为了省钱**——恰恰相反，鼓励该用模型时用。它是为了**可见性**：每一次模型调用都能被看见、被解释。

## 唯一出口

所有调模型的路径（sync 子进程 / async 自 spawn / HTTP 调 provider）都经一个入口：

```
node scripts/model-call.mjs --purpose <id> --caller <name> [--no-session] --timeout <ms> \
     --bin "<model CLI>" -- <args...>
```

- 跑子进程、计时、原样透传输出、退出码照搬
- 记一条台账 + 一条 `model.call` 事件（info）
- **`argsDigest` 只记"形状"**：flag 保留、长文本/提示词一律压成 `<Nch>` —— **绝不记 prompt 全文**

库用法（async 调用点）：`import { recordModelCall } from './model-call.mjs'`

## 台账：`state/q/model-calls-<YYYY-MM-DD>.jsonl`（按天滚动）

```json
{"ts":"…","day":"2026-12-18","purpose":"ext-check","caller":"check-extensions",
 "category":"定时","kind":"pi","noSession":true,
 "argsDigest":"-p <9ch> --no-session --no-tools","ms":5095,"exitCode":0,
 "tokens":"unknown","registered":true}
```

- `caller` 必须在 **REGISTRY** 里登记（→ 类别：定时 / 派单 / 唤醒 / 人工）
- 未登记 → `registered:false` **并写 warn 事件 `model.call.unregistered`**
- 能拿到 token 数的（HTTP 响应有 `usage`）就记数字；拿不到写 `"unknown"`（**不编**）

## 每天对账 + 板上可见

- `scripts/model-call-summary.mjs` 读当天台账 → 一行：
  `今日模型调用 N 次：定时任务 x、派单 y、唤醒 z、人工 w ｜ 其中无 session 的 k 次`
  → 写 `state/q/model-call-today.json`；有未登记来源 → warn（每天一次）
- 挂在 tick 的日任务上（每 ≤20h 跑一次）
- 板子**第 0 层**一行：`模型调用 | 今日模型调用 N 次：…` —— 让"花了多少"跟"做了多少"一样可见

## 自检（grep 断言）

`scripts/check-model-call.mjs`：扫 `scripts/*.mjs`，凡出现"直调模型 CLI / 打 provider 端点"的痕迹，
必须要么引用了 `model-call`（CLI 或 `recordModelCall`），要么在基础设施放行名单（常量定义 / 只做存在性检查的 `health` / 本脚本）。
**退出码 0 = 没有绕过；1 = 有裸调用。**

## 设计取舍

- **不**为了"看起来省"去砍调用（该调就调）；只**不许**"调了没人知道"。
- **不**记 prompt 全文（可能有隐私）——记 purpose + 参数形状 + 耗时 + 退出码 + token 估计。
- 台账是**追加式**的：不修改历史行；按天一个文件，删不删由用户定。
