"""Organizer identity review, official topic editing, and reviewed topic merges."""
from datetime import datetime, timedelta, timezone
import json
from typing import Literal
from urllib.parse import urlparse
from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field, field_validator
from ..auth import admin, student, current_user, optional_user
from ..db import write_db, get_db_readonly, now, notify
from ..schemas import Input, AttachmentUpload, ResourceItem
from ..attachments import decode_attachment, attachment_response
from ..organizer_service import active_organizer, identity_active, manages_topic, organizer_identities, require_identity, record
from ..topic_service import PERIOD_REQUIRED_CATEGORIES, canonical_period, normalize_topic_part, resolve_post_topic, same_period, save_topic_resources, topic_payload

router = APIRouter(prefix='/api', tags=['组织者与主题认证'])


class LinkInput(Input):
    @field_validator('proof_url', 'official_url', check_fields=False)
    @classmethod
    def web_link(cls, value):
        if value and (urlparse(value).scheme not in ('http', 'https') or not urlparse(value).netloc):
            raise ValueError('请输入完整的 HTTP 或 HTTPS 链接')
        return value


class OrganizerApplication(LinkInput):
    organization: str = Field(min_length=1, max_length=100)
    statement: str = Field(min_length=1, max_length=3000)
    proof_url: str = Field(default='', max_length=1000)
    proof: AttachmentUpload | None = None


class Review(Input):
    approve: bool
    reason: str = Field(min_length=1, max_length=1000)


class OrganizerReview(Review):
    valid_days: int | None = Field(default=None, ge=1, le=3650, strict=True)


class ClaimReview(Review):
    competing_request_ids: list[int] | None = None


class Validity(Input):
    valid_days: int = Field(ge=1, le=3650, strict=True)
    reason: str = Field(min_length=1, max_length=1000)


class Reason(Input):
    reason: str = Field(min_length=1, max_length=1000)


class TopicEdit(LinkInput):
    description: str | None = Field(default=None, max_length=10000)
    official_url: str | None = Field(default=None, max_length=1000)
    resources: list[ResourceItem] | None = Field(default=None, max_length=10)


class TopicCreate(TopicEdit):
    category: Literal['课程项目', '学科竞赛', '学术科研', '兴趣活动', '公益实践']
    name: str = Field(min_length=1, max_length=100)
    period: str = Field(default='', max_length=60)
    identity_id: int = Field(gt=0)


class Certification(Input):
    certification: Literal['platform', '']
    reason: str = Field(min_length=1, max_length=1000)


class MergeApplication(Input):
    source_ids: list[int] = Field(default_factory=list)
    source_id: int | None = Field(default=None, gt=0)
    target_id: int = Field(gt=0)
    statement: str = Field(min_length=1, max_length=2000)


class ClaimApplication(Input):
    identity_id: int = Field(gt=0)
    statement: str = Field(min_length=1, max_length=2000)


def identity_payload(row):
    return {**request_payload(row), 'active': identity_active(row)}


def claim_requests(db, user_id=None):
    where = 'WHERE i.user_id=?' if user_id is not None else ''
    return [dict(row) for row in db.execute(
        'SELECT r.*,t.name AS topic_name,t.period,i.organization,u.name AS user_name '
        'FROM topic_claim_requests r JOIN topics t ON t.id=r.topic_id '
        'JOIN organizer_identities i ON i.id=r.identity_id JOIN users u ON u.id=i.user_id '
        f'{where} ORDER BY r.id DESC',
        (user_id,) if user_id is not None else (),
    )]


def request_payload(row):
    return {key: row[key] for key in row.keys() if key not in ('content', 'title')}


def merge_sources(db, request):
    return db.execute(
        'SELECT id,name FROM topics WHERE id=? OR id IN '
        '(SELECT topic_id FROM topic_merge_sources WHERE request_id=?) ORDER BY name,id',
        (request['source_id'], request['id']),
    ).fetchall()


def merge_requests(db, user_id=None):
    where = 'WHERE r.applicant_id=?' if user_id is not None else ''
    return [
        {**dict(row), 'sources': [dict(source) for source in merge_sources(db, row)]}
        for row in db.execute(
            'SELECT r.*,u.name AS user_name,s.name AS source_name,t.name AS target_name '
            'FROM topic_merge_requests r JOIN users u ON u.id=r.applicant_id '
            'JOIN topics s ON s.id=r.source_id JOIN topics t ON t.id=r.target_id '
            f'{where} ORDER BY r.id DESC', (user_id,) if user_id is not None else (),
        )
    ]


def get_topic(db, topic_id, *, active=False):
    topic = db.execute('SELECT * FROM topics WHERE id=?', (topic_id,)).fetchone()
    if not topic:
        raise HTTPException(404, '主题不存在')
    if topic['status'] == 'merged' or (active and topic['status'] != 'active'):
        raise HTTPException(409, '主题状态已变化，请刷新后重试')
    return topic


def merge_target(db, user, source_id, target_id):
    source, target = get_topic(db, source_id, active=True), get_topic(db, target_id, active=True)
    if source_id == target_id or source['category'] != target['category']:
        raise HTTPException(422, '只能合并同分类的不同主题')
    if not same_period(source['period'], target['period']):
        raise HTTPException(422, '只能合并同学期或同届次的主题')
    if not manages_topic(db, user, target):
        raise HTTPException(403, '只能申请合并至所属组织的主题')
    if source['organization_key'] and source['organization_key'] != target['organization_key']:
        raise HTTPException(409, '有负责组织的主题只能合并至同一组织的主题')
    return source, target


@router.get('/organizer')
def organizer_home(user=Depends(current_user), db=Depends(get_db_readonly)):
    identities = organizer_identities(db, user)
    keys = {row['organization_key'] for row in identities if identity_active(row)}
    topics = db.execute("SELECT * FROM topics WHERE organization_key<>'' AND status<>'merged' ORDER BY id DESC")
    return {
        'active': bool(keys), 'identities': [identity_payload(row) for row in identities],
        'requests': [request_payload(r) for r in db.execute('SELECT * FROM organizer_requests WHERE user_id=? ORDER BY id DESC', (user['id'],))],
        'topics': [
            {**topic_payload(row, include_resources=True), 'organization_key': row['organization_key']}
            for row in topics if row['organization_key'] in keys
        ],
        'claims': claim_requests(db, user['id']),
        'merges': merge_requests(db, user['id']),
    }


@router.get('/organizer/topic-options')
def organizer_topic_options(user=Depends(student), db=Depends(get_db_readonly)):
    if not organizer_identities(db, user, active=True):
        raise HTTPException(403, '需要有效的组织者资格')
    return [
        {**topic_payload(row), 'organization_key': row['organization_key']}
        for row in db.execute("SELECT * FROM topics ORDER BY name,period,id")
    ]


@router.post('/organizer/requests', status_code=201)
def apply_organizer(data: OrganizerApplication, user=Depends(student), db=write_db):
    key = normalize_topic_part(data.organization)
    if active_organizer(db, key) or db.execute(
        "SELECT 1 FROM organizer_requests WHERE user_id=? AND organization_key=? AND status='pending'", (user['id'], key)
    ).fetchone():
        raise HTTPException(409, '该组织已有有效身份或待审核申请')
    if not data.proof_url and not data.proof:
        raise HTTPException(422, '请提供证明链接或附件')
    filename, content = None, None
    if data.proof:
        filename, _, content = decode_attachment(data.proof)
    request_id = db.execute('INSERT INTO organizer_requests(user_id,organization,organization_key,title,statement,proof_url,filename,content,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
        (user['id'], data.organization, key, '', data.statement, data.proof_url, filename, content, now())).lastrowid
    record(db, user, 'organizer.apply', str(request_id), user_id=user['id'])
    return {'id': request_id}


@router.get('/organizer/requests/{request_id}/proof')
def proof(request_id: int, user=Depends(current_user), db=Depends(get_db_readonly)):
    row = db.execute('SELECT * FROM organizer_requests WHERE id=?', (request_id,)).fetchone()
    if not row or (row['user_id'] != user['id'] and not (user['is_admin'] and not user['banned'])):
        raise HTTPException(404, '附件不存在')
    if row['content'] is None:
        raise HTTPException(404, '附件不存在')
    return attachment_response(row)


@router.get('/admin/organizers')
def organizer_admin(user=Depends(admin), db=Depends(get_db_readonly)):
    return {
        'requests': [request_payload(r) for r in db.execute('SELECT r.*,u.name AS user_name,u.email FROM organizer_requests r JOIN users u ON u.id=r.user_id ORDER BY r.id DESC')],
        'organizers': [identity_payload(r) for r in db.execute(
            'SELECT i.*,u.name FROM organizer_identities i JOIN users u ON u.id=i.user_id '
            'WHERE u.deleted_at IS NULL AND u.banned=0 AND i.revoked_at IS NULL ORDER BY i.id'
        )],
        'claims': claim_requests(db),
        'merges': merge_requests(db),
        'events': [dict(r) for r in db.execute('SELECT e.*,u.name AS actor_name FROM topic_identity_events e LEFT JOIN users u ON u.id=e.actor_id ORDER BY e.id DESC LIMIT 200')],
    }


@router.post('/admin/organizer-requests/{request_id}/review')
def review_organizer(request_id: int, data: OrganizerReview, user=Depends(admin), db=write_db):
    row = db.execute('SELECT * FROM organizer_requests WHERE id=?', (request_id,)).fetchone()
    if not row:
        raise HTTPException(404, '申请不存在')
    if row['status'] != 'pending':
        raise HTTPException(409, '该申请已处理')
    applicant = db.execute('SELECT * FROM users WHERE id=?', (row['user_id'],)).fetchone()
    if data.approve and (applicant['banned'] or applicant['deleted_at']):
        raise HTTPException(409, '申请人状态已变化，无法通过')
    expires_at = None
    if data.approve:
        if data.valid_days is None:
            raise HTTPException(422, '通过身份审核时必须设置有效天数')
        if active_organizer(db, row['organization_key']):
            raise HTTPException(409, '该组织已有有效组织者')
        expires_at = (datetime.now(timezone.utc) + timedelta(days=data.valid_days)).isoformat()
        db.execute(
            'INSERT INTO organizer_identities(user_id,organization_key,organization,title,expires_at) VALUES(?,?,?,?,?) '
            'ON CONFLICT(user_id,organization_key) DO UPDATE SET organization=excluded.organization, '
            'title=excluded.title,expires_at=excluded.expires_at,revoked_at=NULL',
            (row['user_id'], row['organization_key'], row['organization'], '', expires_at),
        )
    status = 'approved' if data.approve else 'rejected'
    db.execute('UPDATE organizer_requests SET status=?,reviewer_id=?,reason=?,reviewed_at=? WHERE id=?', (status, user['id'], data.reason, now(), request_id))
    detail = data.reason + (f'；有效期至 {expires_at}' if expires_at else '')
    record(db, user, 'organizer.' + status, f'{request_id}: {detail}', user_id=row['user_id'])
    notify(db, row['user_id'], '组织者身份申请' + ('已通过' if data.approve else '未通过') + '：' + detail)
    return {'ok': True}


def reviewable_identity(db, identity_id):
    identity = db.execute(
        'SELECT i.* FROM organizer_identities i JOIN users u ON u.id=i.user_id '
        'WHERE i.id=? AND u.deleted_at IS NULL AND u.banned=0', (identity_id,)
    ).fetchone()
    if not identity:
        raise HTTPException(404, '组织者身份不存在或账号不可用')
    if identity['revoked_at']:
        raise HTTPException(409, '该组织者身份已撤销')
    return identity


@router.post('/admin/organizer-identities/{identity_id}/validity')
def update_validity(identity_id: int, data: Validity, user=Depends(admin), db=write_db):
    identity = reviewable_identity(db, identity_id)
    current = active_organizer(db, identity['organization_key'])
    if current and current['id'] != identity_id:
        raise HTTPException(409, '该组织已有其他有效组织者')
    expires_at = (datetime.now(timezone.utc) + timedelta(days=data.valid_days)).isoformat()
    db.execute('UPDATE organizer_identities SET expires_at=? WHERE id=?', (expires_at, identity_id))
    record(db, user, 'organizer.validity', f'{identity["organization"]}：{identity["expires_at"]} → {expires_at}；{data.reason}', user_id=identity['user_id'])
    notify(db, identity['user_id'], f'{identity["organization"]}组织者身份有效期已调整为 {expires_at}：{data.reason}')
    return {'expires_at': expires_at}


@router.post('/admin/organizer-identities/{identity_id}/revoke')
def revoke_organizer(identity_id: int, data: Reason, user=Depends(admin), db=write_db):
    identity = reviewable_identity(db, identity_id)
    db.execute('UPDATE organizer_identities SET revoked_at=? WHERE id=?', (now(), identity_id))
    record(db, user, 'organizer.revoked', f'{identity["organization"]}：{data.reason}', user_id=identity['user_id'])
    notify(db, identity['user_id'], f'{identity["organization"]}组织者身份已撤销：{data.reason}')
    return {'ok': True}


def assign_topic_organization(db, topic_id, identity, user):
    db.execute(
        "UPDATE topics SET organization_key=?,organization_label=?,certified_at=?,certified_by=?,"
        "certification='organizer',updated_at=? WHERE id=?",
        (identity['organization_key'], identity['organization'], now(), user['id'], now(), topic_id),
    )


@router.post('/topic-attachments', status_code=201)
def upload_topic_attachment(data: AttachmentUpload, user=Depends(student), db=write_db):
    filename, _, content = decode_attachment(data)
    cutoff = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    db.execute(
        "DELETE FROM topic_attachments WHERE owner_id=? AND topic_id IS NULL AND created_at<? "
        "AND id NOT IN (SELECT json_extract(item.value,'$.attachment_id') FROM drafts d, "
        "json_each(d.payload,'$.topic_resources') item WHERE d.user_id=? AND item.type='object' "
        "AND json_type(item.value,'$.attachment_id')='integer')",
        (user['id'], cutoff, user['id']),
    )
    attachment_id = db.execute(
        'INSERT INTO topic_attachments(owner_id,filename,content,created_at) VALUES(?,?,?,?)',
        (user['id'], filename, content, now()),
    ).lastrowid
    return {'id': attachment_id, 'filename': filename, 'size': len(content)}


@router.get('/topic-attachments/{attachment_id}')
def download_topic_attachment(attachment_id: int, preview: bool = False,
                              user=Depends(optional_user), db=Depends(get_db_readonly)):
    row = db.execute(
        'SELECT filename,content FROM topic_attachments WHERE id=? AND (topic_id IS NOT NULL OR owner_id=?)',
        (attachment_id, user['id'] if user and not user['banned'] else None),
    ).fetchone()
    return attachment_response(row, preview)


def save_topic_info(db, user, topic, data):
    if data.resources is not None:
        save_topic_resources(db, topic['id'], user['id'], data.resources)
    db.execute(
        'UPDATE topics SET description=?,official_url=?,updated_at=? WHERE id=?',
        (data.description if data.description is not None else topic['description'],
         data.official_url if data.official_url is not None else topic['official_url'], now(), topic['id']),
    )


@router.post('/topics', status_code=201)
def create_topic(data: TopicCreate, user=Depends(student), db=write_db):
    identity = require_identity(db, user, data.identity_id)
    period = canonical_period(data.period) if data.category in PERIOD_REQUIRED_CATEGORIES else data.period
    before = {row['id'] for row in db.execute('SELECT id FROM topics WHERE category=?', (data.category,))}
    topic_id = resolve_post_topic(db, data.category, topic_id=None, name=data.name, period=period, creator_id=user['id'], required=True)
    if topic_id in before:
        raise HTTPException(409, {'message': '该主题已存在', 'topic_id': topic_id})
    save_topic_info(db, user, get_topic(db, topic_id), data)
    assign_topic_organization(db, topic_id, identity, user)
    record(db, user, 'topic.created', '官方认证', topic_id=topic_id)
    return topic_payload(get_topic(db, topic_id), include_resources=True)


@router.patch('/topics/{topic_id}/info')
def edit_topic(topic_id: int, data: TopicEdit, user=Depends(student), db=write_db):
    topic = get_topic(db, topic_id)
    if not user['is_admin'] and (topic['status'] != 'active' or not manages_topic(db, user, topic)):
        raise HTTPException(403, '只能编辑所属组织的有效主题')
    save_topic_info(db, user, topic, data)
    record(db, user, 'topic.edited', '更新主题介绍和资料', topic_id=topic_id)
    return topic_payload(get_topic(db, topic_id), include_resources=True)


@router.post('/admin/topics/{topic_id}/certification')
def certify_topic(topic_id: int, data: Certification, user=Depends(admin), db=write_db):
    topic = get_topic(db, topic_id)
    if topic['organization_key'] or topic['certification'] == 'organizer':
        raise HTTPException(409, '官方认证主题由所属组织维护')
    if data.certification and not topic['official_url'] and not any(
        item['type'] == 'link' for item in json.loads(topic['resources_json'])
    ):
        raise HTTPException(422, '请先补充官方链接作为平台认证来源')
    db.execute('UPDATE topics SET certification=?,certified_at=?,certified_by=?,updated_at=? WHERE id=?',
        (data.certification, now() if data.certification else None, user['id'] if data.certification else None, now(), topic_id))
    record(db, user, 'topic.certification', data.certification + ': ' + data.reason, topic_id=topic_id)
    return topic_payload(get_topic(db, topic_id))


@router.post('/topics/{topic_id}/claim-requests', status_code=201)
def apply_claim(topic_id: int, data: ClaimApplication, user=Depends(student), db=write_db):
    identity = require_identity(db, user, data.identity_id)
    topic = get_topic(db, topic_id, active=True)
    require_claimable(topic)
    if db.execute(
        "SELECT 1 FROM topic_claim_requests WHERE topic_id=? AND identity_id=? AND status='pending'",
        (topic_id, identity['id']),
    ).fetchone():
        raise HTTPException(409, '已有待审核的接管申请')
    request_id = db.execute(
        'INSERT INTO topic_claim_requests(topic_id,identity_id,statement,created_at) VALUES(?,?,?,?)',
        (topic_id, identity['id'], data.statement, now()),
    ).lastrowid
    record(db, user, 'claim.applied', f'{identity["organization"]}：#{request_id}', topic_id=topic_id)
    return {'id': request_id}


def require_claimable(topic):
    if topic['organization_key'] or topic['certification'] != 'platform':
        raise HTTPException(409, '仅可接管尚未分配组织的平台认证主题')


@router.post('/admin/topic-claim-requests/{request_id}/review')
def review_claim(request_id: int, data: ClaimReview, user=Depends(admin), db=write_db):
    row = db.execute(
        'SELECT r.*,i.user_id FROM topic_claim_requests r JOIN organizer_identities i ON i.id=r.identity_id WHERE r.id=?',
        (request_id,),
    ).fetchone()
    if not row:
        raise HTTPException(404, '接管申请不存在')
    if row['status'] != 'pending':
        raise HTTPException(409, '该申请已处理')
    if data.approve:
        topic = get_topic(db, row['topic_id'], active=True)
        applicant = db.execute('SELECT * FROM users WHERE id=?', (row['user_id'],)).fetchone()
        identity = require_identity(db, applicant, row['identity_id'])
        require_claimable(topic)
        competing = db.execute(
            "SELECT r.id,i.user_id FROM topic_claim_requests r JOIN organizer_identities i ON i.id=r.identity_id "
            "WHERE r.topic_id=? AND r.id<>? AND r.status='pending'", (row['topic_id'], request_id),
        ).fetchall()
        if data.competing_request_ids is not None and set(data.competing_request_ids) != {r['id'] for r in competing}:
            raise HTTPException(409, '该主题的待审核申请已变化，请重新比较后再通过')
        assign_topic_organization(db, topic['id'], identity, user)
        for request in competing:
            close_claim(db, user, request, row['topic_id'], 'rejected', '该主题已由另一申请接管')
    close_claim(db, user, row, row['topic_id'], 'approved' if data.approve else 'rejected', data.reason)
    return {'ok': True}


def close_claim(db, user, row, topic_id, status, reason):
    db.execute(
        'UPDATE topic_claim_requests SET status=?,reviewer_id=?,reason=?,reviewed_at=? WHERE id=?',
        (status, user['id'], reason, now(), row['id']),
    )
    record(db, user, 'claim.' + status, f'#{row["id"]}：{reason}', topic_id=topic_id, user_id=row['user_id'])
    notify(db, row['user_id'], '主题接管申请' + ('已通过' if status == 'approved' else '未通过') + '：' + reason)


@router.post('/topic-merge-requests', status_code=201)
def apply_merge(data: MergeApplication, user=Depends(student), db=write_db):
    source_ids = data.source_ids or ([data.source_id] if data.source_id else [])
    if not source_ids or len(source_ids) != len(set(source_ids)) or (data.source_ids and data.source_id is not None):
        raise HTTPException(422, '请选择至少一个来源主题，每个主题只可选择一次')
    for source_id in source_ids:
        merge_target(db, user, source_id, data.target_id)
        if db.execute(
            "SELECT 1 FROM topic_merge_requests r WHERE r.target_id=? AND r.status='pending' "
            "AND (r.source_id=? OR EXISTS (SELECT 1 FROM topic_merge_sources s WHERE s.request_id=r.id AND s.topic_id=?))",
            (data.target_id, source_id, source_id),
        ).fetchone():
            raise HTTPException(409, '所选来源主题已有合并至该目标的待审核申请')
    request_id = db.execute(
        'INSERT INTO topic_merge_requests(applicant_id,source_id,target_id,statement,created_at) VALUES(?,?,?,?,?)',
        (user['id'], source_ids[0], data.target_id, data.statement, now()),
    ).lastrowid
    db.executemany('INSERT INTO topic_merge_sources(request_id,topic_id) VALUES(?,?)',
                   [(request_id, source_id) for source_id in source_ids[1:]])
    record(db, user, 'merge.applied', str(request_id), topic_id=data.target_id)
    return {'id': request_id}


@router.post('/admin/topic-merge-requests/{request_id}/review')
def review_merge(request_id: int, data: Review, user=Depends(admin), db=write_db):
    row = db.execute('SELECT * FROM topic_merge_requests WHERE id=?', (request_id,)).fetchone()
    if not row:
        raise HTTPException(404, '申请不存在')
    if row['status'] != 'pending':
        raise HTTPException(409, '该申请已处理')
    if data.approve:
        applicant = db.execute('SELECT * FROM users WHERE id=?', (row['applicant_id'],)).fetchone()
        sources = merge_sources(db, row)
        from .topics import merge_topic
        from ..schemas import TopicMerge
        for source in sources:
            merge_target(db, applicant, source['id'], row['target_id'])
        for source in sources:
            merge_topic(source['id'], TopicMerge(target_topic_id=row['target_id']), user, db)
    status = 'approved' if data.approve else 'rejected'
    db.execute('UPDATE topic_merge_requests SET status=?,reviewer_id=?,reason=?,reviewed_at=? WHERE id=?', (status, user['id'], data.reason, now(), request_id))
    record(db, user, 'merge.' + status, f'{request_id}: {data.reason}', topic_id=row['target_id'])
    notify(db, row['applicant_id'], '主题合并申请' + ('已通过' if data.approve else '未通过') + '：' + data.reason)
    return {'ok': True}
