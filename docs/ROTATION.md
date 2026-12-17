# ROTATION —— 会话轮换（续命）：把壳换掉，组织不动

> 一个长期在线的"唯一决策者"会话会越来越大（几十 MB、上万条）。**轮换** = 换一个干净的新会话，
> 让它**对用户无感**：身份、规矩、记忆、板子、工具全部还在，只是"壳"换了。

## 0. 一句话设计

> **秘书长 = 一套「文件里的组织」+ 一条可替换的会话。**
> 会话是壳（会老、会大、可以换）；身份/规矩/记忆/板子/工具都在文件里（不随会话走）。

## 1. 无感的三层

| 层 | 靠什么 |
|---|---|
| **能力无感** | 身份卡 + 扩展（每个会话起手自动挂） + 家规/记忆/板/脚本 —— 都在文件里，新会话一样拿得到 |
| **脉络无感** | **交接档**（自动生成）：身份规矩索引 / 最近 72h 摘要 / 未决清单 / 最近用户发言 / 入口速查 |
| **入口无感** | 新会话同名（如"秘书长"），旧会话归档——用户看到的仍是那一个入口 |

## 2. 两处指针（改它们 = 换壳）

| 文件 | 字段 | 谁用 |
|---|---|---|
| `state/secretary.json` | `sessionId` / `sessionPath` / `cwd` | "谁是秘书长"的唯一定义 |
| `state/q/paseo-agent.json`（或等价投递目标） | `agentId` / `sessionId` | 叫醒/投递往哪发 |

## 3. 流程（`scripts/rotate-secretary.mjs`）

```
Phase 0  检查：旧 jsonl 存在；无活跃派单（有 ⇒ 拒绝，--force 可越）
Phase 1  交接档 → state/handoff/secretary-handoff-<new8>.md
         归档 copy（只 copy，不删）→ state/archive/secretary-sessions/<date>/<sessionId>.jsonl + meta.json
Phase 2  新会话：<agent CLI> --session-id <new-uuid> --name <同名> … + 一条 seed（指向交接档）
         → 导出 paseo / import → 新 agentId
         → 备份 *.bak-<ts> → **tmp+rename 原子改**两处指针
         → 旧 agent archive（旧 jsonl 本体不动）
Phase 3  自检：新 jsonl 在、两处指针一致；health / verify 全绿
Phase 4  留痕：state/q/secretary-rotation-log.jsonl + 板上卡（A2 可见）
回滚     --rollback <ts>：用 *.bak-<ts> 还原两处指针（旧会话从未动过）
```

**失败自愈**：备份之后任一步抛错 → 自动用 `.bak-<ts>` 回滚两指针 + 记 `rolledBack:true`。

## 4. 安全护栏

- 改前备份两处指针为 `*.bak-<ts>`；写入用 tmp + rename（原子）
- 归档只 **copy**，从不删除旧 jsonl（"只增不删"）
- **不自动触发**：只由用户口头说"把秘书长迁移到新会话"时跑；阈值只提醒（**不做提醒骚扰**）
- `--dry` 是默认：跑一遍只打印计划，**一个字节都不改**（测试时比对 md5）
- 测试 `--fake`：在临时 root 里用假 jsonl 走完 apply→verify→rollback，不碰真实锚点

## 5. 归档目录（可很多代）

```
state/archive/secretary-sessions/
  2026-12-17/<sessionId>.jsonl  + meta.json     ← 第一代
  2027-03-02/<uuid>.jsonl       + meta.json     ← 第二代
```

`scripts/list-secretary-sessions.mjs` 一行一代：id(短) / 状态(active|archived) / 日期 / 大小 / 行数 / 交接档
（`meta.json` 里带 bytes/lines/source/handoff/rotatedTo；没有 meta 的 jsonl 也会被列出，防漏）。

## 6. 何时该轮换

- 会话 jsonl 很大（几十 MB）且开始影响打开/重连速度；
- 或用户主动说"迁到新会话"。
  **不设自动阈值触发**——那是用户的决定，不是脚本的决定。
