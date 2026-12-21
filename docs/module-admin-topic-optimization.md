# 管理员主题管理 + 组织者审核优化 — 增量设计

> 分支：`develop`（基线 223b639）
> 技术栈（不可改）：后端 FastAPI + SQLite（原生 sqlite3，无 ORM）；前端 React 19 + TS + Vite + HashRouter + 手写 fetch。

## 1. 需求背景与目标

在组织者功能（组织者工作台、主题合并、接管申请）已上线的基础上，收尾「管理员权限」相关的 6 项优化：

1. `/admin/topics` 增加按主题类型（`topics.certification`）的筛选。
2. `OrganizerAdmin` 由 3 个 tab 拆为 5 个 tab，把「待审核」下堆叠的 3 个 section 拆成独立栏目。
3. `CreateTopic` 表单统一「必填加 `*`、选填无提示」风格。
4. 管理员可编辑主题的「名称 + 分类 + 介绍」（当前名称/分类创建后锁死）。
5. 删除「添加别名」前端入口。
6. 「恢复使用」补充确认弹窗；并明确归档/恢复均不删除关联招募。

已确认无需改动（不纳入设计）：合并主题多对一（`TopicMergePicker` 多选 + `/admin/topics/merge` 批量）、归档方向的确认弹窗。

## 2. 关键决策表

| 编号 | 决策 | 结论 | 理由 |
|------|------|------|------|
| D1 | 管理员编辑名称/分类/介绍的接口形态 | **新增管理员专用接口 `PATCH /admin/topics/{id}/edit`**，不改 `TopicEdit`/`PATCH /topics/{id}/info` | 现有 `edit_topic` 同时被组织者使用，把 name/category 塞进 `TopicEdit` 会模糊权限边界、带来「组织者越权改名称」的风险。独立接口从路由层面（`Depends(admin)`）隔离权限，组织者仍只能改介绍/资料。 |
| D2 | 名称编辑的去重 | 重算 `normalized_name`，冲突检测复用 `canonical_topic`/别名查找的同一套「同分类 + 规范名 + 规范学期」键逻辑，**但用排除自身的 SQL 而不是复用 `resolve_post_topic`** | `resolve_post_topic` 面向「发帖时解析/创建」，含创建分支与 409 结构（带 `topic_id`）语义，不适合直接套用在「编辑」。复用 `normalize_topic_part` + `topic_canonical_key`/`topic_aliases` 唯一键，逻辑等价且可控。 |
| D3 | 分类切换的 period 处理 | 必填类之间切换：保留原 period；非必填 → 必填：**必须补 period**（否则 422）；必填 → 非必填：**清空 period**；非必填之间：保持空。 | `PERIOD_REQUIRED_CATEGORIES = {课程项目, 学科竞赛}`。分类决定 period 是否必需，切换时必须迁移，否则会出现「必填类无学期」或「非必填类残留学期」的脏数据。 |
| D4 | 分类切换时的别名处理 | **分类变化时清空该主题全部别名**（`DELETE FROM topic_aliases WHERE topic_id=?`），并在审计里记录条数 | 别名表有 `category` 字段且 `resolve_post_topic` 按「别名.category == 发帖 category」匹配；分类切换后旧别名跨类解析会导致「A 类帖子命中 B 类主题」的错乱。别名功能本已废弃、历史数据极少，直接清空最安全、实现最简单。 |
| D5 | 官方主题（organizer）是否允许管理员改名称/分类 | **允许**，但编辑**不动** `organization_id / organization_key / organization_label / certification` | category/name 是主题身份属性，与「归属组织」正交；官方主题同样可能存在名称笔误/分类选错，管理员应有最终修正权。不动组织字段即不改变组织归属。 |
| D6 | 删除「添加别名」 | 仅删前端入口与表单；**保留后端 `POST /admin/topics/{id}/aliases`** | 别名表仍被 `resolve_post_topic`/`merge_topic`/`edit_topic_period` 用于名称去重与解析；`tests/test_topics.py` 仍覆盖该接口。删除后端接口无收益、徒增风险。 |
| D7 | 归档/恢复 | 归档与恢复统一走确认弹窗；后端不变（仅 `UPDATE topics SET status`） | 归档方向已有确认，仅恢复方向缺确认，补齐即可。`set_topic_archived` 只改 `status`，`posts.topic_id` 外键不动，故归档/恢复都不删除招募。 |
| D8 | 组织者审核 5 栏目 | **纯前端拆分**，`GET /admin/organizers` 不动 | 后端已一次返回 `requests/claims/merges/organizers/events`，前端当前按 view 过滤；只需改 view 枚举 + 渲染拆分，无后端改动。 |
| D9 | 表单 `*` 号统一范围 | **只改 `CreateTopic`**（必填加 `*`、选填去「（选填）」），**不改 `Publish`** | 用户明确口径是「创建主题表单：必填加 `*`、选填无提示」。`Publish` 的选填项带「（选填）」是既有风格且不在本次诉求内，改动会扩大范围、引入无关回归。 |

## 3. 后端接口变更

### 3.1 新增 Schema（`backend/app/schemas.py`）

在 `TopicPeriodEdit` 附近新增（`Literal`/`Optional` 已在文件顶部 import）：

```python
class TopicAdminEdit(Input):
    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    category: Optional[Literal['课程项目', '学科竞赛', '学术科研', '兴趣活动', '公益实践']] = None
    period: Optional[str] = Field(default=None, max_length=60)
    description: Optional[str] = Field(default=None, max_length=10000)
```

字段语义（均为可选，传哪个改哪个）：
- `name`：新名称；`None` 表示不改。
- `category`：新分类；`None` 表示不改。
- `period`：**仅在「非必填类 → 必填类」切换时读取**，用于补学期/届次；其它情况忽略（period 更正继续用现有 `PATCH /admin/topics/{id}/period`）。
- `description`：主题介绍；`None` 表示不改，`''` 表示清空。

### 3.2 扩展 `GET /admin/topics`（`backend/app/routers/topics.py` 的 `admin_topics`）

签名改为：

```python
@router.get("/admin/topics")
def admin_topics(
    certification: Optional[str] = Query(default=None, pattern=r'^(|platform|organizer)$'),
    user=Depends(admin),
    db=write_db,
):
```

SQL 增加可选 WHERE（放在 `LEFT JOIN posts` 之后、`GROUP BY` 之前）：

```python
where = ""
params = []
if certification is not None:
    where = "WHERE t.certification=?"
    params.append(certification)
rows = db.execute(
    "SELECT t.*,count(p.id) AS post_count,"
    "count(CASE WHEN p.status='open' THEN 1 END) AS active_post_count FROM topics t "
    "LEFT JOIN posts p ON p.topic_id=t.id "
    f"{where} GROUP BY t.id "
    "ORDER BY CASE t.status WHEN 'active' THEN 0 WHEN 'archived' THEN 1 ELSE 2 END,t.category,t.name,t.period",
    params,
).fetchall()
```

取值映射：`None`=全部、`''`=普通主题、`platform`=平台主题、`organizer`=官方主题。

### 3.3 新增 `PATCH /admin/topics/{topic_id}/edit`（`backend/app/routers/topics.py`）

```python
@router.patch("/admin/topics/{topic_id}/edit")
def edit_admin_topic(topic_id: int, data: TopicAdminEdit, user=Depends(admin), db=write_db):
    topic = db.execute("SELECT * FROM topics WHERE id=? AND status<>'merged'", (topic_id,)).fetchone()
    if not topic:
        raise HTTPException(404, "主题不存在或已合并")

    new_category = data.category or topic["category"]

    # period 迁移（D3）
    if new_category in PERIOD_REQUIRED_CATEGORIES:
        if topic["category"] in PERIOD_REQUIRED_CATEGORIES:
            new_period = topic["period"]           # 必填类之间切换：保留，忽略 data.period
        else:
            if not data.period:
                raise HTTPException(422, "切换到该分类需要填写学期或届次")
            new_period = canonical_period(data.period)
    else:
        new_period = ""                            # 非必填类：清空，忽略 data.period

    new_name = (data.name or topic["name"]).strip()
    new_normalized_name = normalize_topic_part(new_name)
    new_normalized_period = normalize_topic_part(new_period)

    changed_key = (new_category, new_normalized_name, new_normalized_period) != (
        topic["category"], topic["normalized_name"], topic["normalized_period"],
    )
    if changed_key:
        # 同名同（分类+规范学期）冲突：规范名 / 他人别名 二选一命中即 409
        if db.execute(
            "SELECT 1 FROM topics WHERE category=? AND normalized_name=? AND normalized_period=? "
            "AND id<>? AND status<>'merged'",
            (new_category, new_normalized_name, new_normalized_period, topic_id),
        ).fetchone() or db.execute(
            "SELECT 1 FROM topic_aliases WHERE category=? AND normalized_name=? AND normalized_period=? "
            "AND topic_id<>?",
            (new_category, new_normalized_name, new_normalized_period, topic_id),
        ).fetchone():
            raise HTTPException(409, "该名称和学期/届次已属于其他主题")

    # 分类变化：清空本主题全部别名（D4）
    alias_count = 0
    if new_category != topic["category"]:
        alias_count = db.execute("DELETE FROM topic_aliases WHERE topic_id=?", (topic_id,)).rowcount

    db.execute(
        "UPDATE topics SET name=?,category=?,period=?,normalized_name=?,normalized_period=?,"
        "description=COALESCE(?,description),updated_at=? WHERE id=?",
        (new_name, new_category, new_period, new_normalized_name, new_normalized_period,
         data.description, now(), topic_id),
    )
    # 若新规范名恰好与本主题某条别名重复（仅名称编辑、同分类时可能），删除该冗余别名
    db.execute(
        "DELETE FROM topic_aliases WHERE topic_id=? AND category=? AND normalized_name=? AND normalized_period=?",
        (topic_id, new_category, new_normalized_name, new_normalized_period),
    )

    record(db, user, "topic.edited",
           f'名称「{topic["name"]}」→「{new_name}」；分类「{topic["category"]}」→「{new_category}」'
           + (f"；清理别名 {alias_count} 条" if alias_count else ""),
           topic_id=topic_id)
    return topic_payload(db.execute("SELECT * FROM topics WHERE id=?", (topic_id,)).fetchone(), include_resources=True)
```

要点：
- 只允许编辑 `status <> 'merged'` 的主题（archived 也可编辑，便于恢复前先修正）。
- 冲突检测严格排除自身（`id<>?` / `topic_id<>?`），因此「名称不变、只改分类/介绍」不会误报。
- 不触碰 `organization_id / organization_key / organization_label / certification / certified_*`（D5）。
- `description` 用 `COALESCE(?, description)`：`None` 保持原值、`''` 清空。

### 3.4 调用时序（mermaid）

```mermaid
sequenceDiagram
    participant A as 管理员(TopicManager)
    participant F as 前端 TopicAdminEdit
    participant B as FastAPI edit_admin_topic
    participant D as SQLite(write_db)

    A->>F: 点「编辑主题」并提交 {name?, category?, period?, description?}
    F->>B: PATCH /admin/topics/{id}/edit
    B->>D: SELECT * FROM topics WHERE id=? AND status<>'merged'
    alt 不存在或已合并
        B-->>F: 404
    end
    B->>B: 计算 new_category / new_period / new_normalized_*
    alt 非必填类→必填类 且未提供 period
        B-->>F: 422 需填学期
    end
    alt 新键与其他主题/别名冲突
        B-->>F: 409
    end
    alt 分类变化
        B->>D: DELETE FROM topic_aliases WHERE topic_id=?
    end
    B->>D: UPDATE topics SET name/category/period/normalized_*/description
    B->>D: DELETE 自身与新规范名重复的别名
    B->>D: INSERT topic_identity_events (record)
    B-->>F: topic_payload(include_resources)
    F->>F: toast + topics.refresh()
```

## 4. 前端改动

### 4.1 `frontend/src/pages/TopicManager.tsx`（主题管理页）

1. **筛选（需求 1）**：新增 `certification` 状态，`useData` 路径动态化：

   ```tsx
   const [certification, setCertification] = useState<string | null>(null);
   const path = certification === null
     ? '/admin/topics'
     : '/admin/topics?' + new URLSearchParams({ certification }).toString();
   const topics = useData<ManagedTopic[]>(path, 0, true, true);
   ```

   在 `Header` 下方加筛选下拉（沿用现有 `.tabs`/`.panel` 风格，无需新样式）：

   ```tsx
   <select aria-label="按主题类型筛选" value={certification ?? ''}
     onChange={(e) => setCertification(e.target.value === '' ? null : e.target.value)}>
     <option value="">全部类型</option>
     <option value="">普通主题</option>       {/* 注意：value 为空串映射 certification='' */}
     <option value="platform">平台主题</option>
     <option value="organizer">官方主题</option>
   </select>
   ```

   > 注意：`全部` 与 `普通` 都显示为空串 value，但用「是否等于 `''`」区分（`全部` 的 option 在 JSX 里写成 `value=""` 与 `普通` 冲突）。为避免两个空串 option 歧义，改用 sentinel：给「全部」用 `value="__all__"`，onChange 时 `'__all__' → null`、`'' → ''`、其余原样。实现时以 sentinel 为准。

2. **删除别名入口（需求 5）**：删除 `aliasFor / aliasName / aliasPeriod` 状态、`addAlias()` 函数、「添加别名」按钮（现 136–140 行）与别名表单（现 163–175 行）。**保留**卡片上「别名：」标签展示块（现 127–132 行，展示历史别名仍有意义）。

3. **恢复确认（需求 6）**：去掉按钮里的直接 `void archive(topic)` 分支，归档/恢复统一 `setPendingArchive(topic)`；`pendingArchive` 弹窗按 `status` 区分文案与按钮：

   ```tsx
   <button ... onClick={() => { setError(''); setPendingArchive(topic); }}>
     {topic.status === 'archived' ? '恢复使用' : '归档主题'}
   </button>
   ```
   ```tsx
   {pendingArchive && (
     <Modal title={pendingArchive.status === 'archived' ? '恢复使用' : '归档主题'} onClose={...}>
       <p>{pendingArchive.status === 'archived'
         ? `恢复「${topicLabel(pendingArchive)}」后，可继续接收新招募；现有招募关联不会被删除。`
         : `${topicLabel(pendingArchive)}归档后停止接收新招募，现有资料和 ${pendingArchive.active_post_count} 条在招帖仍可查看。`}</p>
       <div className="actions">
         <button className="btn secondary" ...>取消</button>
         <button className={pendingArchive.status === 'archived' ? 'btn' : 'btn danger'} ... onClick={() => void archive(pendingArchive)}>
           {pendingArchive.status === 'archived' ? '确认恢复' : '确认归档'}
         </button>
       </div>
     </Modal>
   )}
   ```

4. **编辑名称/分类/介绍（需求 4）**：卡片 actions 里新增「编辑主题」按钮（对所有 `status !== 'merged'` 的主题可用），打开新的 `TopicAdminEdit` 弹窗组件（见 4.2）。

### 4.2 新增 `frontend/src/components/TopicAdminEdit.tsx`

提取为独立组件，避免 `TopicManager` 继续膨胀，且便于单独测试。

Props：
```ts
{ topic: ManagedTopic; onClose: () => void; onSaved: () => void }
```

内部状态：`name`（默认 `topic.name`）、`category`（默认 `topic.category`）、`period`（默认 `''`，仅切换进必填类时使用）、`description`（默认 `topic.description`）、`busy`、`error`。

表单字段：
- 「主题名称 *」：`<input required maxLength={100} value={name} onChange={...} />`
- 「分类 *」：`<select value={category} onChange={...}>`（5 类）
- 「学期 / 届次 *」：**仅当 `category ∈ {课程项目, 学科竞赛}` 且 `topic.category ∉ {课程项目, 学科竞赛}` 时显示**，用 `<TopicPeriodInput value={period} onChange={setPeriod} />`，前端校验非空。
- 「主题介绍」：`<textarea maxLength={10000} value={description} onChange={...} />`（选填，无「（选填）」文字）。

提交体：`{ name, category, description, ...(需要补 period 时加 period) }`，调用 `write('/admin/topics/' + topic.id + '/edit', 'PATCH', body)`。成功后 `toast('主题已更新')` + `onSaved()`（触发 `topics.refresh()`）。

顶部提示：`<p className="notice">名称与分类由管理员更正；更正名称不改变招募关联。官方主题的分类/名称更正不影响其负责组织。</p>`（可选，帮助理解 D5）。

### 4.3 `frontend/src/pages/Organizers.tsx`

**A. `OrganizerAdmin` 5 栏目（需求 2）**

改 `view` 枚举与默认值：

```tsx
const view = ['identity', 'merge', 'claim', 'history', 'identities'].includes(requestedView)
  ? requestedView : 'identity';
```

Tab 链接（替换现 762–771 行的 3 个链接）：

| tab | `to` | 内容 |
|-----|------|------|
| 身份申请审核（N） | `?view=identity` | `requests` 中 `status==='pending'` |
| 主题合并申请审核（N） | `?view=merge` | `merges` 中 `status==='pending'` |
| 主题接管申请审核（N） | `?view=claim` | `claims` 中 `status==='pending'` |
| 审核历史 | `?view=history` | 三类中 `status!=='pending'` + 最近操作记录 |
| 身份有效期 | `?view=identities` | 组织者身份 + 组织列表（现有 identities 逻辑） |

列表派生（替换现 676–679 行的 `visible` 逻辑）：

```tsx
const isHistory = view === 'history';
const requests = (view === 'identity' || isHistory)
  ? (data.data?.requests ?? []).filter((r) => isHistory ? r.status !== 'pending' : r.status === 'pending') : [];
const merges = (view === 'merge' || isHistory)
  ? (data.data?.merges ?? []).filter((m) => isHistory ? m.status !== 'pending' : m.status === 'pending') : [];
const claims = (view === 'claim' || isHistory)
  ? (data.data?.claims ?? []).filter((c) => isHistory ? c.status !== 'pending' : c.status === 'pending') : [];
```

渲染条件（替换各 section 的 `view !== 'identities'` 门控）：
- 身份申请 section：`{(view === 'identity' || isHistory) && !!requests.length && ...}`
- 主题接管申请 section：`{(view === 'claim' || isHistory) && !!claims.length && ...}`
- 主题合并申请 section：`{(view === 'merge' || isHistory) && !!merges.length && ...}`
- 身份有效期 section：`view === 'identities'`
- 最近操作记录：`view === 'history'`

每个「审核」tab 的待审计数：`data.data?.requests.filter(r => r.status === 'pending').length`（merges/claims 同理）。空态文案按当前 view 显示（如「暂无待审核身份申请」「暂无审核历史」）。

> `choose()` / `submit()` / `rename()` / `operation` 弹窗逻辑、`claimsByTopic` 分组、`claimImpact` 竞争申请逻辑均不变。

**B. `CreateTopic` 表单 `*` 号（需求 3）**

仅改 label 文案（`Field` 组件把 label 原样渲染）：

| 现 label | 改为 |
|----------|------|
| `分类` | `分类 *` |
| `主题名称` | `主题名称 *` |
| `学期 / 届次` | `学期 / 届次 *`（仍仅课程项目/学科竞赛显示） |
| `主题介绍（选填）` | `主题介绍` |

同时更新 365 行提示（原「主题发布后，名称和分类无法修改」已不准确，因为管理员可更正）：

```
主题发布后，名称和分类默认锁定；如需更正请联系管理员。
```

`EditInfo` 无需改动：其字段均为选填（介绍 + 资料），且文案已无「（选填）」。

**C. `Publish.tsx` 不改**（D9）。

### 4.4 其它前端文件

- `frontend/src/types.ts`：新增 `interface TopicAdminEditInput { name?: string; category?: string; period?: string; description?: string }`（供 `TopicAdminEdit` 使用，可选）。
- `frontend/src/styles.css`：无必需新样式（复用 `.tabs`、`.panel`、`.actions`、`.btn`、`.topic-info-form`）。若需让筛选下拉靠右对齐可加一行，非必需。
- `frontend/src/App.tsx`：无需改动（`/admin/topics` → `TopicManager` 路由已存在）。

## 5. 数据库影响

**无 schema 变更（无需迁移）。** 理由：

- `topics` 表已具备 `name / category / period / normalized_name / normalized_period / description / status / certification / organization_*` 全部所需列。
- `topic_aliases` 表结构不变；编辑名称/分类只做 UPDATE / DELETE，不新增列。
- 唯一索引 `topic_canonical_key(category, normalized_name, normalized_period) WHERE status<>'merged'` 与 `topic_aliases` 的 `UNIQUE(category, normalized_name, normalized_period)` 继续保证去重，编辑逻辑在 UPDATE 前先做冲突校验，不会触发约束异常（除并发极端情况，见待确认事项 U1）。

仅产生运行期数据变更：
- 改名称：`UPDATE topics SET name, normalized_name, updated_at`。
- 改分类：`UPDATE topics SET category, period, normalized_name, normalized_period, updated_at` + `DELETE FROM topic_aliases WHERE topic_id=?`。
- 改介绍：`UPDATE topics SET description`。

## 6. 任务分解（T01~T03）

> 说明：本模块为既有代码库的增量改动，无新增配置文件/依赖，故不存在「项目基础设施」任务。按「后端 / 前端主题管理页 / 前端组织者页」三个内聚模块拆分，尽量减少线性依赖。

| 任务 | 名称 | 源文件 | 依赖 | 优先级 |
|------|------|--------|------|--------|
| T01 | 后端：管理员主题编辑与筛选接口 | `backend/app/schemas.py`（新增 `TopicAdminEdit`）<br>`backend/app/routers/topics.py`（`admin_topics` 加筛选；新增 `edit_admin_topic`）<br>`backend/tests/test_topics.py`（新增：筛选、编辑名称/分类、分类切换 period 迁移、别名清空、冲突 409） | 无 | P0 |
| T02 | 前端：主题管理页（筛选 / 编辑 / 删别名 / 恢复确认） | `frontend/src/pages/TopicManager.tsx`<br>`frontend/src/components/TopicAdminEdit.tsx`（新增）<br>`frontend/src/types.ts`（新增 `TopicAdminEditInput`） | T01（依赖接口契约） | P0 |
| T03 | 前端：组织者页（审核 5 栏目 + 创建主题 `*` 号） | `frontend/src/pages/Organizers.tsx`（`OrganizerAdmin` 5-tab 拆分；`CreateTopic` label 统一 + 提示文案更新）<br>`frontend/src/styles.css`（如筛选下拉需要微调，可选） | 无（与 T01/T02 解耦，可并行） | P0 |

依赖图：

```mermaid
graph TD
    T01[后端 主题编辑与筛选] --> T02[前端 主题管理页]
    T03[前端 组织者页] 
```

## 7. 待确认事项

- **U1（并发冲突）**：`edit_admin_topic` 先 SELECT 再 UPDATE，依赖唯一索引兜底；极端并发下若两请求同时把不同主题改到同一规范键，第二个 UPDATE 会触发 `sqlite3.IntegrityError`。当前 `resolve_post_topic` 对此有 try/except 兜底，本接口建议按同样方式兜底返回 409「该名称已属于其他主题，请刷新后重试」。（建议实现时加上，成本低。）
- **U2（重分类不改存量招募分类）**：管理员把主题从「学术科研」改到「课程项目」时，该主题下既有 `posts.category` 仍保持创建时的旧分类（posts 用 `topic_id` 关联，不随主题分类回写）。主题详情页与主题列表计数均按 `topic_id` 聚合，不受影响；仅大厅按帖子自身 category 展示。**当前按「不回写帖子分类」处理**，请在验收时确认可接受。
- **U3（恢复使用后状态）**：归档→恢复仅把 `status` 改回 `active`，不会自动重开已结束/被下架的招募帖子（`posts.status` 独立）。当前设计符合预期，无需额外逻辑。
- **U4（官方主题改名与组织者感知）**：管理员改官方主题名称后，不通知组织者（与现有 `rename_organization` 行为一致，不额外通知）。如需通知可后续加 `notify`，本设计不包含。

## 8. 验收 / 验证要点（供 QA）

1. **筛选**：`/admin/topics` 全部/普通/平台/官方四档，普通= `certification=''` 的主题，平台/官方分别精确匹配；筛选后计数与列表一致。
2. **编辑名称**：改名后重算 normalized 名，重复名（同分类+同学期）被 409 拦截；改名不影响 `post_count` 与 `active_post_count`。
3. **编辑分类 + period 迁移**：
   - 非必填类 → 课程项目/学科竞赛：不填 period 提交被前端/后端拦（422）；填后正常迁移。
   - 必填类 → 非必填类：period 被清空，主题页不再显示学期。
   - 必填类之间（课程项目↔学科竞赛）：period 保留。
4. **别名**：编辑分类后，该主题别名被清空（`admin_topics` 返回 `aliases=[]`）；仅编辑名称时别名保留。前端不再出现「添加别名」按钮/表单。
5. **官方主题边界**：编辑官方（organizer）主题名称/分类后，`organization` / `organization_id` / `certification='organizer'` 不变。
6. **恢复确认**：归档与恢复都出现确认弹窗；恢复文案不含「删除招募」表述。
7. **归档/恢复不删招募**：归档后再恢复，`post_count` 不变，原招募仍可在主题详情页看到。
8. **5 栏目**：身份申请 / 主题合并申请 / 主题接管申请 / 审核历史 / 身份有效期 5 个 tab 独立展示，待审计数正确，审核通过/驳回流程与改造前一致。
9. **`*` 号**：CreateTopic 中「分类 * / 主题名称 * / 学期·届次 *」带 `*`，「主题介绍」无「（选填）」；Publish 表单不受影响。
