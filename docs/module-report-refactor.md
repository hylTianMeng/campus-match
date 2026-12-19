# 举报类型收敛 + 会话/群聊级举报 — 增量实现规格

> 项目：CampusCrew / TsingMate 校园组队互助平台
> 分支：`develop`
> 作者：架构师 高见远（software-architect-6）
> 目标：举报管理从「4 类」收敛为「3 类」，并把私信/群聊举报升级为「会话级 / 群聊级」，使管理员能真正核验「私信诈骗」这类理由。

---

## 0. 结论速览（TL;DR）

1. **移除 `user` 类型**：管理员举报管理只处理 `post` / `message` / `chat_message` 三类。
2. **语义升级**：`message` 的 `target_id` 改为「会话对方 `peer` 的 users.id」，`chat_message` 的 `target_id` 改为「群聊 `group_chats.id`」。
3. **保留右键举报入口**，但语义同步升级为「举报该消息所在的整个会话/群聊」，并用新增可空列 `subject_message_id` 记录具体消息作为证据锚点（不再把消息 id 当 target_id）。
4. **个人主页举报**从「举报用户」改为「举报向导」：选举报类型 →（招募/群聊）选具体目标 → 填理由。
5. **管理员直查接口路径不变**，内部逻辑从「按 target_id 找消息再定位会话」改为「直接按 target_id 定位会话/群聊」。
6. **幂等迁移**：整表重建 `reports`（新 CHECK + 新列），并把旧 `message`/`chat_message` 行原地转成新语义、删除旧 `user` 行。

---

## 1. 需求背景与目标

现状：举报 4 类 `post` / `user` / `message` / `chat_message`。其中 `message`/`chat_message` 已支持管理员「举报直查」（PR #103）；但 `user` 类型举报只能跳「进入用户管理」，管理员看不到私信/群聊，无法核验「私信诈骗」这类理由。

改造目标：

1. 管理员举报管理只处理 3 类：`post`（招募）、`message`（私信会话）、`chat_message`（群聊）。
2. 用户仍可从对方个人主页发起举报，但入口变成「引导选择」：
   - 「招募」→ 选对方发布的某个招募（`owner_id == 对方`）；
   - 「消息（私信）」→ 定位到「举报者 ↔ 对方」的整个私信会话；
   - 「群聊」→ 选对方所在的某个群聊（对方为该群聊成员）；
   - 最后填写举报理由（复用现有弹窗样式）。
3. 提交后管理员看到的是 3 类举报，都能跳转查看对应招募/私信会话/群聊。

关键用户拍板：**采用「会话/群聊级举报」，需改后端数据模型**；私信举报 target = 整个会话（双方用户），群聊举报 target = 整个群聊。

---

## 2. 关键决策表

| 编号 | 决策 | 内容与理由 |
|------|------|-----------|
| **D1** | 收敛为 3 类，语义升级（选项 a 的变体） | `target_type` 仅保留 `post` / `message` / `chat_message`，移除 `user`。`message` → 私信会话（`target_id` = peer 用户 id），`chat_message` → 群聊（`target_id` = group_chats.id）。理由：与「管理员只处理 3 类」完全一致，避免 5 类并存带来的歧义与去重/查询分叉。 |
| **D2** | 保留右键单条消息举报入口，但升级为「举报所在会话/群聊」 | 右键仍可就地举报，但不再把「消息 id」当 target。改用 `subject_message_id` 记录具体消息 id 作为锚点，`target_id` 统一指向会话 peer / 群聊 chat_id。理由：管理员直查本来就展示整个会话，单条消息 id 作为 target 与「会话级」语义冲突；锚点列既保留精确性又统一了 target 语义。 |
| **D3** | 新增可空列 `subject_message_id`（多态，无外键） | 值为 `messages.id`（当 target_type=`message`）或 `chat_messages.id`（当 target_type=`chat_message`），否则 NULL。不参与去重键。理由：单列即可覆盖两类消息，避免加两列；多态列不加 FK（指向两张表无法建单一外键）。 |
| **D4** | 私信会话字段映射：`target_id` = `subject_user_id` = peer | 会话天然有 `reporter_id` 在列内，只需再存一个 peer，无需 first/second 两列。`subject_user_id`（被举报人）= peer。理由：`reports.reporter_id` 已存在，复用即可，零新增列。 |
| **D5** | 群聊举报：`subject_user_id` 必须显式传入，指向「被举报的具体成员」 | 从主页进入时 = 对方（profile 主人）；从右键进入时 = 消息发送者。前端 `chat_message` 类型必须带 `subject_user_id`。理由：管理员「封禁」动作作用于 `subject_user_id`，必须明确「对谁采取措施」。见 §8 待确认项 Q1。 |
| **D6** | 会话举报要求「会话已存在」（双方至少一条消息） | `message` 类型校验：peer 为有效未注销用户、非本人、且 `messages` 表存在双方任一方向的消息。理由：举报「会话」但无会话则无证据可核验，与旧 `message` 校验「举报者须为收发双方」口径一致。见 §8 Q4。 |
| **D7** | 群聊举报要求举报者当前为该群聊成员 | `chat_message` 类型校验：`chat_members` 存在 `user_id=reporter AND deleted_at IS NULL`，且 `group_chats.retention_until IS NULL`。与现有 `require_membership` 口径一致，防止对无关群聊发起举报。 |
| **D8** | 旧数据迁移策略 | 整表重建 `reports`：`message`/`chat_message` 旧行按消息反查后原地转成新语义；`user` 旧行**删除**（处罚历史仍完整保留在 `admin_actions`/`post_actions`）。理由：`user` 类型已无法表达为任何新类型，且其治理结果不依赖 reports 行。见 §8 Q3。 |
| **D9** | 管理员直查接口路径不变、语义调整 | 4 个直查接口路径保持（减少前端改动），内部改为「按 `reporter_id + target_id`（会话）/ 按 `target_id=chat_id`（群聊）」定位，并在响应里回传 `subject_message_id` 供前端高亮。 |

---

## 3. 数据模型变更

### 3.1 `reports` 表新 DDL（写入 `backend/app/governance.sql`）

```sql
CREATE TABLE IF NOT EXISTS reports(
  id INTEGER PRIMARY KEY,
  reporter_id INTEGER NOT NULL REFERENCES users(id),
  target_type TEXT NOT NULL CHECK(target_type IN ('post','message','chat_message')),
  target_id INTEGER NOT NULL,
  subject_user_id INTEGER NOT NULL REFERENCES users(id),
  post_id INTEGER,
  subject_message_id INTEGER,
  reason TEXT NOT NULL,
  target_summary TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','resolved','dismissed')),
  resolution TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL DEFAULT '',
  admin_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_report
  ON reports(reporter_id,target_type,target_id) WHERE status='pending';
```

变更点：CHECK 去掉 `'user'`；新增 `subject_message_id INTEGER`（可空，无外键，多态指向 `messages.id` 或 `chat_messages.id`）。

### 3.2 `target_id` / `subject_user_id` / `post_id` / `subject_message_id` 字段映射

| target_type | 含义 | `target_id` | `subject_user_id`（被举报人，封禁对象） | `post_id` | `subject_message_id` |
|-------------|------|-------------|------------------------------------------|-----------|----------------------|
| `post` | 招募 | `posts.id` | `posts.owner_id` | `posts.id` | NULL |
| `message` | 私信会话 | `peer`（会话对方的 `users.id`） | `peer`（同一人） | NULL | 右键举报时=该 `messages.id`；主页引导时=NULL |
| `chat_message` | 群聊 | `group_chats.id` | 被举报成员：主页=对方 `users.id`；右键=消息 `sender_id` | `group_chats.post_id` | 右键举报时=该 `chat_messages.id`；主页引导时=NULL |

> 说明：`message` 类型下 `target_id == subject_user_id == peer`，用现有 `reporter_id` 表达会话的另一方，无需新增 first/second 列。

### 3.3 迁移 SQL（`db.py init_db()` 内嵌，幂等）

触发条件：`reports` 表存在且 `PRAGMA table_info(reports)` 中无 `subject_message_id` 列（同时覆盖「老 4 类表」与「更老的 3 类无 chat_message 表」两种情况）。将现有 `db.py` 156–179 行的重建块整体替换为：

```sql
CREATE TABLE reports_rebuilt(
  id INTEGER PRIMARY KEY,
  reporter_id INTEGER NOT NULL REFERENCES users(id),
  target_type TEXT NOT NULL CHECK(target_type IN ('post','message','chat_message')),
  target_id INTEGER NOT NULL,
  subject_user_id INTEGER NOT NULL REFERENCES users(id),
  post_id INTEGER,
  subject_message_id INTEGER,
  reason TEXT NOT NULL,
  target_summary TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','resolved','dismissed')),
  resolution TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL DEFAULT '',
  admin_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

-- 1) post 原样迁移（subject_message_id 置 NULL）
INSERT INTO reports_rebuilt(
  id,reporter_id,target_type,target_id,subject_user_id,post_id,subject_message_id,
  reason,target_summary,status,resolution,action,admin_id,created_at,resolved_at)
SELECT id,reporter_id,'post',target_id,subject_user_id,post_id,NULL,
       reason,target_summary,status,resolution,action,admin_id,created_at,resolved_at
FROM reports WHERE target_type='post';

-- 2) message：旧 target_id=消息id → 新 target_id=会话对方 peer；原消息 id 落到锚点列
INSERT INTO reports_rebuilt(
  id,reporter_id,target_type,target_id,subject_user_id,post_id,subject_message_id,
  reason,target_summary,status,resolution,action,admin_id,created_at,resolved_at)
SELECT r.id,r.reporter_id,'message',
       CASE WHEN m.sender_id=r.reporter_id THEN m.recipient_id ELSE m.sender_id END,
       r.subject_user_id,NULL,r.target_id,
       r.reason,r.target_summary,r.status,r.resolution,r.action,r.admin_id,r.created_at,r.resolved_at
FROM reports r JOIN messages m ON m.id=r.target_id
WHERE r.target_type='message';

-- 3) chat_message：旧 target_id=消息id → 新 target_id=群聊 chat_id；原消息 id 落到锚点列
INSERT INTO reports_rebuilt(
  id,reporter_id,target_type,target_id,subject_user_id,post_id,subject_message_id,
  reason,target_summary,status,resolution,action,admin_id,created_at,resolved_at)
SELECT r.id,r.reporter_id,'chat_message',
       m.chat_id,r.subject_user_id,r.post_id,r.target_id,
       r.reason,r.target_summary,r.status,r.resolution,r.action,r.admin_id,r.created_at,r.resolved_at
FROM reports r JOIN chat_messages m ON m.id=r.target_id
WHERE r.target_type='chat_message';

-- 4) user：直接删除（封禁/下架历史已存于 admin_actions / post_actions，不随 reports 丢失）

DROP TABLE reports;
ALTER TABLE reports_rebuilt RENAME TO reports;
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_report
  ON reports(reporter_id,target_type,target_id) WHERE status='pending';
```

> 幂等性：`reports_sql` 为空（全新库）时跳过该块，由 `governance.sql` 的 `CREATE TABLE IF NOT EXISTS` 直接建新表；老库重建后 `subject_message_id` 已存在，重复启动不再触发。

---

## 4. 后端接口变更

### 4.1 `ReportCreate` schema（`backend/app/schemas.py`）

```python
class ReportCreate(Reason):
    target_type: Literal["post", "message", "chat_message"]
    target_id: int = Field(gt=0)
    subject_user_id: Optional[int] = Field(default=None, gt=0)   # chat_message 必填
    subject_message_id: Optional[int] = Field(default=None, gt=0) # 右键单条消息举报时携带
```

### 4.2 `POST /api/reports`（`create_report`，`routers/governance.py:63-124`）

各分支校验与字段组装：

| target_type | 校验 | subject_id | summary | post_id | subject_message_id |
|-------------|------|------------|---------|---------|--------------------|
| `post` | `require_post` + `require_visible` | `post.owner_id` | `post.title` | `post.id` | NULL |
| `message` | peer 存在且未注销、`peer != reporter`、双方至少一条 `messages` 记录；若带 `subject_message_id` 则校验该消息属于该会话 | peer（=`target_id`） | `f"私信会话（与 {peer.name}）"` | NULL | `data.subject_message_id`（校验通过后） |
| `chat_message` | chat 存在且 `retention_until IS NULL`、举报者为 `deleted_at IS NULL` 成员、`subject_user_id` 必填且为 `chat_members` 成员；若带 `subject_message_id` 则校验该消息属于该 chat | `data.subject_user_id` | `f"群聊「{chat.title}」"` | `chat.post_id` | `data.subject_message_id`（校验通过后） |

统一保留原有收尾逻辑：`subject_id == user.id → 422`；按 `(reporter_id, target_type, target_id)` 查重 `status='pending'`；`INSERT` 时写入 `subject_message_id`。

校验 SQL 参考：

```python
# message 分支
peer = db.execute("SELECT * FROM users WHERE id=? AND deleted_at IS NULL", (data.target_id,)).fetchone()
if not peer: raise HTTPException(404, "用户不存在")
if peer["id"] == user["id"]: raise HTTPException(422, "不能举报自己")
conv = db.execute(
    "SELECT 1 FROM messages WHERE (sender_id=? AND recipient_id=?) OR (sender_id=? AND recipient_id=?) LIMIT 1",
    (user["id"], peer["id"], peer["id"], user["id"]),
).fetchone()
if not conv: raise HTTPException(404, "双方暂无会话，无法举报")
if data.subject_message_id:
    ok = db.execute(
        "SELECT 1 FROM messages WHERE id=? AND ((sender_id=? AND recipient_id=?) OR (sender_id=? AND recipient_id=?))",
        (data.subject_message_id, user["id"], peer["id"], peer["id"], user["id"]),
    ).fetchone()
    if not ok: raise HTTPException(404, "消息不存在或不属于该会话")
subject_id, summary, post_id = peer["id"], f"私信会话（与 {peer['name']}）", None

# chat_message 分支
chat = db.execute(
    "SELECT c.id,c.post_id,p.title FROM group_chats c JOIN posts p ON p.id=c.post_id WHERE c.id=? AND c.retention_until IS NULL",
    (data.target_id,),
).fetchone()
if not chat: raise HTTPException(404, "群聊不存在")
member = db.execute(
    "SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=? AND deleted_at IS NULL",
    (data.target_id, user["id"]),
).fetchone()
if not member: raise HTTPException(403, "你不在该群聊中")
if data.subject_user_id is None: raise HTTPException(422, "群聊举报需指定被举报人")
subject = db.execute(
    "SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?",
    (data.target_id, data.subject_user_id),
).fetchone()
if not subject: raise HTTPException(404, "被举报人不在该群聊中")
if data.subject_message_id:
    ok = db.execute(
        "SELECT 1 FROM chat_messages WHERE id=? AND chat_id=?",
        (data.subject_message_id, data.target_id),
    ).fetchone()
    if not ok: raise HTTPException(404, "消息不存在或不属于该群聊")
subject_id, summary, post_id = data.subject_user_id, f"群聊「{chat['title']}」", chat["post_id"]
```

### 4.3 `GET /api/admin/reports`（`routers/governance.py:143-172`）

列表主查询不变（`SELECT r.*, u.name AS subject_name`）。附带的 `conversation` / `chat` 逻辑改为直接按新语义定位：

```python
def _name(db, user_id):
    row = db.execute("SELECT name FROM users WHERE id=?", (user_id,)).fetchone()
    return row["name"] if row else None

if row["target_type"] == "message":
    first, second = sorted((row["reporter_id"], row["target_id"]))
    item["conversation"] = {
        "first_user_id": first,
        "second_user_id": second,
        "first_name": _name(db, first),
        "second_name": _name(db, second),
    }
elif row["target_type"] == "chat_message":
    chat = db.execute(
        "SELECT c.id AS chat_id, c.post_id, p.title FROM group_chats c JOIN posts p ON p.id=c.post_id WHERE c.id=?",
        (row["target_id"],),
    ).fetchone()
    item["chat"] = dict(chat) if chat else None
```

> `subject_message_id` 已随 `SELECT r.*` 输出到 `item`，无需额外处理。

### 4.4 举报直查接口（路径不变，语义调整）

| 接口 | 旧语义 | 新语义 |
|------|--------|--------|
| `GET /admin/reports/{id}/messages` | 用 `target_id` 查消息定位会话 | 校验 `target_type='message'`，直接用 `reporter_id` + `target_id(peer)` 组成会话 |
| `GET /admin/reports/{id}/message-attachment/{message_id}` | 同上定位会话后取附件 | 校验 `target_type='message'`，用 `reporter_id` + `target_id(peer)` 校验附件消息属于该会话 |
| `GET /admin/reports/{id}/chat-messages` | 用 `target_id` 查 `chat_messages` 定位 chat | 校验 `target_type='chat_message'`，`target_id` 即 `chat_id`，直接查群聊 |
| `GET /admin/reports/{id}/chat-message-attachment/{message_id}` | 同上定位 chat 后取附件 | 校验 `target_type='chat_message'`，附件消息 `chat_id == target_id` |

`/messages` 响应新增 `subject_message_id`：

```json
{
  "conversation": { "first_user_id": 2, "second_user_id": 3, "first_name": "…", "second_name": "…" },
  "messages": [ /* 最多 200 条，按 id 升序 */ ],
  "subject_message_id": 123
}
```

`/chat-messages` 响应新增 `subject_message_id`：

```json
{
  "chat": { "chat_id": 5, "post_id": 9, "title": "…", "owner_id": 2, "dissolved_at": null, "read_only": false },
  "messages": [ /* 最多 200 条 */ ],
  "subject_message_id": 456
}
```

> 前端证据视图可按 `subject_message_id` 高亮锚点消息（可选增强，P2）。

### 4.5 `resolve_report`（`routers/governance.py:175-215`）

无需改动：`ban` 仍作用于 `subject_user_id`（现为 peer / 被举报成员），`take-down` 仍仅 `post` 类型。群聊的「强制解散」继续走已实现的 `POST /api/admin/chats/{chat_id}/dissolve`。

---

## 5. 前端改动

### 5.1 `GET /api/people/{id}` 新增 `common_chats`（`routers/community.py:33-63`）

个人主页举报「群聊」需要「举报者与被举报者共同所在且仍活跃」的群聊列表。在 `person()` 返回里追加（`person_id != user["id"]` 时，否则 `None`）：

```python
"common_chats": [
    dict(r)
    for r in db.execute(
        """SELECT c.id AS chat_id, c.post_id, p.title
           FROM chat_members me
           JOIN chat_members them ON them.chat_id = me.chat_id AND them.user_id = ?
           JOIN group_chats c ON c.id = me.chat_id AND c.retention_until IS NULL
           JOIN posts p ON p.id = c.post_id
           WHERE me.user_id = ? AND me.deleted_at IS NULL
             AND them.deleted_at IS NULL AND them.user_id <> ?
           ORDER BY c.id DESC""",
        (person_id, user["id"], user["id"]),
    )
] if person_id != user["id"] else None,
```

> 隐私安全：`common_chats` 只返回「举报者自己已是成员」的群聊，不因对方 `public_teams=0` 而泄露新信息。

### 5.2 举报组件（`frontend/src/components/SafetyActions.tsx`）

**① `ReportButton` 扩展**：新增可选 `subjectUserId` / `subjectMessageId`，提交时带上：

```tsx
export function ReportButton({
  type, targetId, subjectUserId, subjectMessageId,
  triggerClassName, onOpen, onClosed,
}: {
  type: 'post' | 'message' | 'chat_message';
  targetId: number;
  subjectUserId?: number;
  subjectMessageId?: number;
  triggerClassName?: string; onOpen?: () => void; onClosed?: () => void;
}) {
  // submit 改为：
  await write('/reports', 'POST', {
    target_type: type,
    target_id: targetId,
    subject_user_id: subjectUserId,
    subject_message_id: subjectMessageId,
    reason,
  });
}
```

**② 新增 `PersonReportButton`**（主页举报向导）：

```tsx
export function PersonReportButton({
  person, posts, commonChats,
}: {
  person: Person;
  posts: Post[];
  commonChats: { chat_id: number; post_id: number; title: string }[];
}) {
  // 状态：open, step('type'|'form'), type, postId, chatId, reason, error, busy
  // payload():
  //   post  → { target_type:'post', target_id: postId, reason }
  //   message → { target_type:'message', target_id: person.id, reason }
  //   chat_message → { target_type:'chat_message', target_id: chatId, subject_user_id: person.id, reason }
}
```

交互流程：

1. 点「举报」→ 打开 Modal，Step 1 选举报类型（招募 / 消息（私信）/ 群聊）。
2. 选「招募」→ 下拉选择 `posts`（对方发布的招募，标题即 `posts[].title`，`target_id = post.id`）。
3. 选「消息（私信）」→ 无二级选择，展示「举报你与「{person.name}」的整个私信会话」。
4. 选「群聊」→ 下拉选择 `commonChats`（`target_id = chat_id`，`subject_user_id = person.id`）。
5. Step 2 填理由（复用现有 `Field`/`ErrorNote`/`btn` 样式），提交 `POST /reports`。

> `posts` 为空时「招募」选项禁用；`commonChats` 为空时「群聊」选项禁用；「消息（私信）」是否可选由后端「双方有会话」最终判定（前端不额外探测，提交 404 时展示后端提示即可）。

### 5.3 右键菜单接线（`MessageContextMenu.tsx` + 调用方）

`MessageContextMenu` 新增 `reportTarget` 回调，替代原先「`target.message.id` 当 targetId」：

```tsx
reportTarget?: (message: T) => {
  targetId: number;           // 会话 peer / 群聊 chat_id
  subjectUserId?: number;     // 群聊时 = 消息发送者
  subjectMessageId: number;   // 具体消息 id（锚点）
};
// 渲染处：
{!target.own && reportType && reportTarget && (
  <ReportButton type={reportType} {...reportTarget(target.message)}
    triggerClassName="msg-dot-item" onOpen={...} onClosed={...} />
)}
```

调用方：

- `Messages.tsx`（私信会话内，`peerId` 已在作用域）：
  ```tsx
  <MessageContextMenu ... reportType="message"
    reportTarget={(m) => ({ targetId: peerId, subjectMessageId: m.id })} />
  ```
- `GroupChat.tsx`（群聊内，`chatId` 已在作用域）：
  ```tsx
  <MessageContextMenu ... reportType="chat_message"
    reportTarget={(m) => ({ targetId: chatId, subjectUserId: m.sender_id, subjectMessageId: m.id })} />
  ```

### 5.4 个人主页（`People.tsx`）

- `PublicProfile` 接口新增 `common_chats: { chat_id: number; post_id: number; title: string }[] | null`。
- 第 169 行 `<ReportButton type="user" targetId={p.id} />` 替换为：
  ```tsx
  <PersonReportButton person={p} posts={p.posts ?? []} commonChats={p.common_chats ?? []} />
  ```

### 5.5 管理端（`Governance.tsx`）

- `Report` 接口：`target_type` 收敛为 `'post' | 'message' | 'chat_message'`；`conversation` 改为 `{ first_user_id; second_user_id; first_name?; second_name? }`；新增 `subject_message_id?: number`。
- 类型筛选下拉（197–210 行）：删除「用户」，文案改为「招募 / 私信会话 / 群聊」。
- 列表操作区：删除 232–236 行的 `user → 进入用户管理` 分支。
- `ReportDirectView` / `ReportChatView`：读取 `result.subject_message_id`，对匹配消息加高亮标记（P2 可选，但接口已返回该字段）。

---

## 6. 数据结构与接口（classDiagram）

```mermaid
classDiagram
    class ReportCreate {
        +target_type: "post" | "message" | "chat_message"
        +target_id: int
        +subject_user_id: int | None
        +subject_message_id: int | None
        +reason: str
    }
    class ReportsTable {
        +id: int
        +reporter_id: int
        +target_type: "post" | "message" | "chat_message"
        +target_id: int
        +subject_user_id: int
        +post_id: int | None
        +subject_message_id: int | None
        +reason: str
        +target_summary: str
        +status: "pending" | "resolved" | "dismissed"
        +resolution: str
        +action: str
        +admin_id: int | None
        +created_at: str
        +resolved_at: str | None
    }
    class GovernanceRouter {
        +create_report(data, user, db) dict
        +reports(status, target_type, limit, offset, user, db) list
        +report_direct_messages(report_id, after, user, db) dict
        +report_direct_message_attachment(report_id, message_id, preview, user, db)
        +report_chat_messages(report_id, after, user, db) dict
        +report_chat_message_attachment(report_id, message_id, preview, user, db)
    }
    class CommunityRouter {
        +person(person_id, user, db) dict
    }
    class ReportButton {
        +type: "post" | "message" | "chat_message"
        +targetId: int
        +subjectUserId?: int
        +subjectMessageId?: int
        +submit() Promise
    }
    class PersonReportButton {
        +person: Person
        +posts: Post[]
        +commonChats: CommonChat[]
        +chooseType() void
        +chooseTarget() void
        +submit() Promise
    }

    ReportCreate --> ReportsTable : 写入
    GovernanceRouter ..> ReportsTable : 读写
    CommunityRouter ..> ReportsTable : 供 common_chats
    ReportButton ..> GovernanceRouter : POST /reports
    PersonReportButton ..> GovernanceRouter : POST /reports
    PersonReportButton ..> CommunityRouter : GET /people/{id}
```

---

## 7. 调用流程（sequenceDiagram）

```mermaid
sequenceDiagram
    autonumber
    participant U as 用户(举报者)
    participant F as 前端 PersonPage/右键菜单
    participant P as GET /people/{id}
    participant R as POST /reports
    participant A as 管理员 GET /admin/reports*
    participant D as SQLite

    U->>F: 进入对方主页 / 右键消息点举报
    F->>P: GET /people/{id}
    P->>D: 查 posts + common_chats
    P-->>F: {posts, common_chats, ...}

    U->>F: 选举报类型(招募/私信/群聊) + 具体目标 + 理由
    F->>R: POST /reports {target_type, target_id, subject_user_id?, subject_message_id?, reason}
    R->>D: 按分支校验 + INSERT reports
    R-->>F: {id, status}

    Note over A,D: 管理员侧核验
    A->>D: GET /admin/reports
    D-->>A: 列表(附 conversation / chat / subject_message_id)
    alt message 会话举报
        A->>D: GET /admin/reports/{id}/messages?after=
        D-->>A: {conversation, messages[], subject_message_id}
    else chat_message 群聊举报
        A->>D: GET /admin/reports/{id}/chat-messages?after=
        D-->>A: {chat, messages[], subject_message_id}
    else post 招募举报
        A->>D: 前端跳 /detail/{target_id}
    end
```

---

## 8. 待确认事项（请产品/主理人拍板）

- **Q1（关键）群聊级举报的被举报人如何确定**：本设计默认「主页进入 = 对方（profile 主人）」、「右键进入 = 消息发送者」，均要求前端显式传 `subject_user_id`。若产品希望「举报整个群聊、subject 指向群聊对应招募 owner」，只需前端把 `subject_user_id` 传为 `chat.owner_id` 即可，**后端契约不变**（仍校验其为群聊成员）。
- **Q2 右键单条消息举报的语义**：本设计默认「保留右键入口，但升级为举报所在会话/群聊 + `subject_message_id` 锚点」（不再以消息 id 作为 target_id）。若产品坚持「单条消息」作为独立举报类型并存，则需回到「5 类」方案，成本更高（去重、直查、列表都要分叉），不建议。
- **Q3 旧 `user` 类型举报数据**：默认迁移时删除（`admin_actions`/`post_actions` 已保留处罚历史）。若要保留「我的举报」里的历史记录，可改为迁移时把 pending 的 user 行置为 `dismissed` 并归档到单独历史表（新增表），默认不做。
- **Q4 会话举报是否要求「已有会话」**：默认要求「双方至少一条消息」；若允许举报「从未私信过的人」，会失去可核验证据，且管理员看到空会话。默认收紧。
- **Q5 `subject_message_id` 高亮**：后端接口已回传该字段，前端是否做「锚点高亮」UI 为 P2 可选；默认本轮只回传字段、不做高亮，避免扩大前端改动面。

---

## 9. 文件清单

**新增：**

| 文件 | 说明 |
|------|------|
| `docs/module-report-refactor.md` | 本文档 |
| `docs/class-diagram.mermaid` | 类图（另存） |
| `docs/sequence-diagram.mermaid` | 时序图（另存） |

**修改：**

| 文件 | 说明 |
|------|------|
| `backend/app/governance.sql` | reports 表 DDL：去 `user` + 新增 `subject_message_id` |
| `backend/app/db.py` | 替换 reports 整表重建迁移块（新 CHECK + 数据转换 + 删 user） |
| `backend/app/schemas.py` | `ReportCreate` 去掉 `user`，新增可选 `subject_user_id` / `subject_message_id` |
| `backend/app/routers/governance.py` | `create_report` 分支重写；`/admin/reports` 附件逻辑；4 个直查接口按新语义定位 |
| `backend/app/routers/community.py` | `person()` 返回新增 `common_chats` |
| `backend/tests/test_governance.py` | 更新 message/user 举报用例 + 新增迁移/会话举报用例 |
| `backend/tests/test_api.py` | 更新 chat_message 举报用例（target_id 改为 chat_id）+ 新增用例 |
| `frontend/src/components/SafetyActions.tsx` | `ReportButton` 扩展 + 新增 `PersonReportButton` |
| `frontend/src/components/MessageContextMenu.tsx` | 新增 `reportTarget` 回调，改为会话/群聊级举报 |
| `frontend/src/pages/People.tsx` | `PublicProfile` + 举报入口换为 `PersonReportButton` |
| `frontend/src/pages/Messages.tsx` | 私信右键 `reportTarget` 传 peer |
| `frontend/src/components/GroupChat.tsx` | 群聊右键 `reportTarget` 传 chat_id + sender_id |
| `frontend/src/pages/Governance.tsx` | 类型筛选项/`Report` 接口/证据视图锚点 |

---

## 10. 任务分解（T01~T04）

> 依据「数据/迁移优先 → 后端接口 → 前端组件 → 前端接线」拆为 4 个任务。T01 为基础设施。

| Task | 名称 | 涉及文件 | 依赖 | 优先级 |
|------|------|----------|------|--------|
| **T01** | 数据模型与幂等迁移 | `backend/app/governance.sql`、`backend/app/db.py`、`backend/app/schemas.py` | — | P0 |
| **T02** | 后端接口重构（create_report / admin 列表 / 直查 / common_chats）+ 后端测试 | `backend/app/routers/governance.py`、`backend/app/routers/community.py`、`backend/tests/test_governance.py`、`backend/tests/test_api.py` | T01 | P0 |
| **T03** | 前端举报组件与个人主页入口 | `frontend/src/components/SafetyActions.tsx`、`frontend/src/components/MessageContextMenu.tsx`、`frontend/src/pages/People.tsx`、`frontend/src/types.ts` | T02（契约） | P0 |
| **T04** | 前端接线与管理员视图 | `frontend/src/pages/Messages.tsx`、`frontend/src/components/GroupChat.tsx`、`frontend/src/pages/Governance.tsx` | T03 | P0 |

### T01 验收要点

- `governance.sql` 的 reports 表 CHECK 只含 3 类，含 `subject_message_id INTEGER`。
- `db.py` 重建块幂等；对含旧 `user` / 旧 `message`/`chat_message` 行的老库，迁移后：user 行删除、message 行 `target_id` 变为 peer、chat_message 行 `target_id` 变为 chat_id、`subject_message_id` 正确回填。
- `ReportCreate` 接受 `subject_user_id` / `subject_message_id`，`user` 类型不再被接受。

### T02 验收要点

- `POST /reports`：`post` 原样；`message` 按 peer + 会话存在校验；`chat_message` 按 chat + 成员 + 被举报人校验；`subject_id==reporter` 仍 422；去重仍按 (reporter,type,target_id)。
- `GET /people/{id}` 返回 `common_chats`（双方共同活跃群聊，对方主页时非空逻辑正确）。
- 4 个直查接口按新语义返回，`message`/`chat_message` 响应含 `subject_message_id`。
- 测试：更新既有 message/chat_message/user 用例，新增「主页会话/群聊举报」「群聊 subject 非成员 404」「旧库迁移」用例。

### T03 验收要点

- `ReportButton` 支持 `subjectUserId`/`subjectMessageId`，旧调用（post 招募）不受影响。
- `PersonReportButton` 完成「类型 → 目标 → 理由」三步向导，三种类型 payload 正确。
- `MessageContextMenu` 通过 `reportTarget` 回调转发会话/群聊级目标，右键举报不再用 `message.id` 当 target。

### T04 验收要点

- 私信/群聊右键举报分别传 peer/chat_id + sender_id + 消息锚点。
- 管理端类型筛选只剩 3 类，`user` 分支移除，会话/群聊「查看」跳转正常。
- （可选 P2）证据视图按 `subject_message_id` 高亮锚点消息。

---

## 11. 任务依赖图

```mermaid
graph TD
    T01[T01 数据模型与幂等迁移] --> T02[T02 后端接口重构 + 测试]
    T02 --> T03[T03 前端举报组件与主页入口]
    T03 --> T04[T04 前端接线与管理员视图]
```

---

## 12. 共享约定（Shared Knowledge）

- 所有后端写操作经 `db=write_db` 在 `WRITE_LOCK` 串行化事务内提交，不自行 `db.commit()`。
- 时间统一 `db.now()`（UTC ISO-8601）。
- 群聊成员/可见性校验复用 `groupchat.require_membership` / `require_chat` 的口径（举报场景「举报者必须为活跃成员」）。
- 前端 `fetch` 统一 `credentials: 'same-origin'`、`/api` 前缀、snake_case 请求体；复用 `Field`/`ErrorNote`/`Modal`/`btn` 样式。
- `reports.one_pending_report` 去重键仍为 `(reporter_id, target_type, target_id)`，`subject_message_id` 不参与去重（同一会话多次右键举报会合并为同一 pending）。
- 管理员「封禁」作用于 `subject_user_id`；「下架」仅 `post`；「强制解散群聊」走 `/api/admin/chats/{chat_id}/dissolve`。
