"""消息撤回的共用规则：发送后 2 分钟内、仅发送者本人可撤回。"""

from datetime import datetime, timedelta, timezone

RECALL_WINDOW = timedelta(minutes=2)


def recall_blocked(created_at: str) -> bool:
    try:
        sent_at = datetime.fromisoformat(created_at)
    except ValueError:
        return True
    if sent_at.tzinfo is None:
        sent_at = sent_at.replace(tzinfo=timezone.utc)
    return datetime.now(timezone.utc) - sent_at > RECALL_WINDOW
