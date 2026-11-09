#!/bin/sh
# 唤醒接口示例：把"唯一的判断者叫醒"接到你自己的 agent runtime 上。
#
# 约定：
#   argv[1] = 判决理由摘要（钟生成，可能为空）
#   退出码 0 = 已确认送达；非 0 = 未确认（钟会记一条 clock.wake warn）
#
# 注意：理由只是"进门理由"，不是工作范围。不要把它当成任务分派写进提示词。
#
# 用法：
#   export SECRETARIAT_WAKE_CMD='sh examples/wake-hook.example.sh'
#   node scripts/tick.mjs --wake

reason="${1:-（无理由）}"

# 例 1：恢复同一个会话（推荐）——"叫醒"必须是恢复，不是新开一个
# your-agent-cli --session "$HOME/.secretariat/state/secretary-session.jsonl" -p "$reason"

# 例 2：无头 agent，靠它自己读板子
# your-agent-cli -p "上班。$reason"

echo "wake-hook: 未配置实际命令（这是示例）" >&2
exit 1
