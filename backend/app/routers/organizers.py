"""Organizer identity review, official topic editing, and reviewed topic merges."""
from datetime import datetime, timedelta, timezone
from typing import Literal
from urllib.parse import urlparse
from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field, field_validator
from ..auth import admin, student, current_user
from ..db import write_db, get_db_readonly, now, notify
from ..schemas import Input, AttachmentUpload
from ..attachments import decode_attachment, attachment_response
from ..organizer_service import active_organizer, require_organizer, record, topic_identity
from ..topic_service import resolve_post_topic, topic_payload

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
    title: str = Field(min_length=1, max_length=100)
    statement: str = Field(min_length=1, max_length=3000)
    proof_url: str = Field(default='', max_length=1000)
    proof: AttachmentUpload | None = None


class Review(Input):
    approve: bool
    reason: str = Field(min_length=1, max_length=1000)


class OrganizerReview(Review):
    valid_days: int | None = Field(default=None, ge=1, le=3650, strict=True)


class Validity(Input):
    valid_days: int = Field(ge=1, le=3650, strict=True)
    reason: str = Field(min_length=1, max_length=1000)


class Reason(Input):
    reason: str = Field(min_length=1, max_length=1000)


class TopicCreate(LinkInput):
    category: Literal['课程项目', '学科竞赛']
    name: str = Field(min_length=1, max_length=100)
    period: str = Field(min_length=1, max_length=60)
    description: str = Field(default='', max_length=10000)
    official_url: str = Field(default='', max_length=1000)


class TopicEdit(LinkInput):
    description: str = Field(max_length=10000)
    official_url: str = Field(default='', max_length=1000)


class Certification(Input):
    certification: Literal['platform', '']
    manager_id: int | None = Field(default=None, gt=0)
    reason: str = Field(min_length=1, max_length=1000)


class MergeApplication(Input):
    source_id: int = Field(gt=0)
    target_id: int = Field(gt=0)
    statement: str = Field(min_length=1, max_length=2000)


def request_payload(row):
    return {key: row[key] for key in row.keys() if key != 'content'}


def get_topic(db, topic_id, *, active=False):
    topic = db.execute('SELECT * FROM topics WHERE id=?', (topic_id,)).fetchone()
    if not topic:
        raise HTTPException(404, '主题不存在')
    if topic['status'] == 'merged' or (active and topic['status'] != 'active'):
        raise HTTPException(409, '主题状态已变化，请刷新后重试')
    return topic


def merge_target(db, user, source_id, target_id):
    require_organizer(user)
    source, target = get_topic(db, source_id, active=True), get_topic(db, target_id, active=True)
    if source_id == target_id or source['category'] != target['category']:
        raise HTTPException(422, '只能合并同分类的不同主题')
    if target['manager_id'] != user['id'] or not topic_identity(db, target)['certification']:
        raise HTTPException(403, '只能申请合并至自己管理的组织方认证主题')
    return source, target


@router.get('/organizer')
def organizer_home(user=Depends(current_user), db=Depends(get_db_readonly)):
    return {
        'expires_at': user['organizer_expires_at'], 'active': active_organizer(user), 'organization': user['organization'], 'title': user['organizer_title'],
        'requests': [request_payload(r) for r in db.execute('SELECT * FROM organizer_requests WHERE user_id=? ORDER BY id DESC', (user['id'],))],
        'topics': [topic_payload(r, db) for r in db.execute("SELECT * FROM topics WHERE manager_id=? AND status<>'merged' ORDER BY id DESC", (user['id'],))],
        'merges': [dict(r) for r in db.execute('SELECT r.*,s.name AS source_name,t.name AS target_name FROM topic_merge_requests r JOIN topics s ON s.id=r.source_id JOIN topics t ON t.id=r.target_id WHERE applicant_id=? ORDER BY r.id DESC', (user['id'],))],
    }


@router.post('/organizer/requests', status_code=201)
def apply_organizer(data: OrganizerApplication, user=Depends(student), db=write_db):
    if active_organizer(user) or db.execute("SELECT 1 FROM organizer_requests WHERE user_id=? AND status='pending'", (user['id'],)).fetchone():
        raise HTTPException(409, '已有有效组织者身份或待审核申请')
    if not data.proof_url and not data.proof:
        raise HTTPException(422, '请提供证明链接或附件')
    filename, content = None, None
    if data.proof:
        filename, _, content = decode_attachment(data.proof)
    request_id = db.execute('INSERT INTO organizer_requests(user_id,organization,title,statement,proof_url,filename,content,created_at) VALUES(?,?,?,?,?,?,?,?)',
        (user['id'], data.organization, data.title, data.statement, data.proof_url, filename, content, now())).lastrowid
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
        'organizers': [dict(r) for r in db.execute("SELECT id,name,organization,organizer_title,organizer_expires_at FROM users WHERE is_organizer=1 AND deleted_at IS NULL AND banned=0")],
        'merges': [dict(r) for r in db.execute('SELECT r.*,u.name AS user_name,s.name AS source_name,t.name AS target_name FROM topic_merge_requests r JOIN users u ON u.id=r.applicant_id JOIN topics s ON s.id=r.source_id JOIN topics t ON t.id=r.target_id ORDER BY r.id DESC')],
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
    if data.approve and (applicant['banned'] or applicant['deleted_at'] or active_organizer(applicant)):
        raise HTTPException(409, '申请人状态已变化，无法通过')
    expires_at = None
    if data.approve:
        if data.valid_days is None:
            raise HTTPException(422, '通过身份审核时必须设置有效天数')
        expires_at = (datetime.now(timezone.utc) + timedelta(days=data.valid_days)).isoformat()
        db.execute('UPDATE users SET is_organizer=1,organization=?,organizer_title=?,organizer_expires_at=? WHERE id=?', (row['organization'], row['title'], expires_at, row['user_id']))
    status = 'approved' if data.approve else 'rejected'
    db.execute('UPDATE organizer_requests SET status=?,reviewer_id=?,reason=?,reviewed_at=? WHERE id=?', (status, user['id'], data.reason, now(), request_id))
    detail = data.reason + (f'；有效期至 {expires_at}' if expires_at else '')
    record(db, user, 'organizer.' + status, f'{request_id}: {detail}', user_id=row['user_id'])
    notify(db, row['user_id'], '组织者身份申请' + ('已通过' if data.approve else '未通过') + '：' + detail)
    return {'ok': True}


@router.post('/admin/organizers/{user_id}/validity')
def update_validity(user_id: int, data: Validity, user=Depends(admin), db=write_db):
    target = db.execute('SELECT * FROM users WHERE id=?', (user_id,)).fetchone()
    if not target:
        raise HTTPException(404, '用户不存在')
    if not target['is_organizer'] or target['banned'] or target['deleted_at']:
        raise HTTPException(409, '该用户身份已撤销或账号不可用，请重新审核身份')
    expires_at = (datetime.now(timezone.utc) + timedelta(days=data.valid_days)).isoformat()
    db.execute('UPDATE users SET organizer_expires_at=? WHERE id=?', (expires_at, user_id))
    record(db, user, 'organizer.validity', f'{target["organizer_expires_at"]} → {expires_at}；{data.reason}', user_id=user_id)
    notify(db, user_id, f'组织者身份有效期已调整至 {expires_at}：{data.reason}')
    return {'expires_at': expires_at}


@router.post('/admin/organizers/{user_id}/revoke')
def revoke_organizer(user_id: int, data: Reason, user=Depends(admin), db=write_db):
    target = db.execute('SELECT * FROM users WHERE id=?', (user_id,)).fetchone()
    if not target:
        raise HTTPException(404, '用户不存在')
    if not target['is_organizer']:
        raise HTTPException(409, '组织者身份已撤销')
    db.execute('UPDATE users SET is_organizer=0 WHERE id=?', (user_id,))
    db.execute("UPDATE topics SET certification='',certified_at=NULL,certified_by=NULL WHERE manager_id=? AND certification='organizer'", (user_id,))
    record(db, user, 'organizer.revoked', data.reason, user_id=user_id)
    notify(db, user_id, '组织者身份已撤销：' + data.reason)
    return {'ok': True}


@router.post('/topics', status_code=201)
def create_topic(data: TopicCreate, user=Depends(student), db=write_db):
    # Resolving an existing name must never claim someone else's topic.
    before = {r['id'] for r in db.execute('SELECT id FROM topics WHERE category=?', (data.category,))}
    topic_id = resolve_post_topic(db, data.category, topic_id=None, name=data.name, period=data.period, creator_id=user['id'])
    if topic_id in before:
        raise HTTPException(409, '该主题已存在，请使用已有主题；组织者可另建官方主题后申请合并')
    official = active_organizer(user)
    db.execute('UPDATE topics SET description=?,official_url=?,manager_id=?,certification=?,certified_at=?,certified_by=? WHERE id=?',
        (data.description, data.official_url, user['id'] if official else None, 'organizer' if official else '', now() if official else None, user['id'] if official else None, topic_id))
    record(db, user, 'topic.created', '组织方认证' if official else '普通主题', topic_id=topic_id)
    return topic_payload(get_topic(db, topic_id), db)


@router.patch('/topics/{topic_id}/info')
def edit_topic(topic_id: int, data: TopicEdit, user=Depends(student), db=write_db):
    topic = get_topic(db, topic_id)
    if not user['is_admin']:
        require_organizer(user)
        if topic['status'] != 'active' or topic['manager_id'] != user['id']:
            raise HTTPException(403, '只能编辑自己管理的有效主题')
    db.execute('UPDATE topics SET description=?,official_url=?,updated_at=? WHERE id=?', (data.description, data.official_url, now(), topic_id))
    record(db, user, 'topic.edited', '更新主题介绍与官方链接', topic_id=topic_id)
    return topic_payload(get_topic(db, topic_id), db)


@router.post('/admin/topics/{topic_id}/certification')
def certify_topic(topic_id: int, data: Certification, user=Depends(admin), db=write_db):
    topic = get_topic(db, topic_id)
    if data.certification and not topic['official_url']:
        raise HTTPException(422, '请先补充官方链接作为平台认证来源')
    if data.manager_id is not None:
        manager = db.execute('SELECT * FROM users WHERE id=?', (data.manager_id,)).fetchone()
        require_organizer(manager)
    if not data.certification and data.manager_id is not None:
        raise HTTPException(422, '撤销认证时不指定负责人')
    db.execute('UPDATE topics SET certification=?,manager_id=?,certified_at=?,certified_by=?,updated_at=? WHERE id=?',
        (data.certification, data.manager_id, now() if data.certification else None, user['id'] if data.certification else None, now(), topic_id))
    record(db, user, 'topic.certification', data.certification + ': ' + data.reason, topic_id=topic_id)
    return topic_payload(get_topic(db, topic_id), db)


@router.post('/topics/{topic_id}/organizer-certification')
def restore_organizer_certification(topic_id: int, user=Depends(student), db=write_db):
    require_organizer(user)
    topic = get_topic(db, topic_id, active=True)
    if topic['manager_id'] != user['id']:
        raise HTTPException(403, '只能认证自己管理的主题')
    if topic['certification'] == 'platform':
        raise HTTPException(409, '该主题已有平台认证')
    db.execute("UPDATE topics SET certification='organizer',certified_at=?,certified_by=?,updated_at=? WHERE id=?", (now(), user['id'], now(), topic_id))
    record(db, user, 'topic.certification', '组织者重新确认主题认证', topic_id=topic_id)
    return topic_payload(get_topic(db, topic_id), db)


@router.post('/topic-merge-requests', status_code=201)
def apply_merge(data: MergeApplication, user=Depends(student), db=write_db):
    merge_target(db, user, data.source_id, data.target_id)
    if db.execute("SELECT 1 FROM topic_merge_requests WHERE source_id=? AND target_id=? AND status='pending'", (data.source_id, data.target_id)).fetchone():
        raise HTTPException(409, '已有待审核的合并申请')
    request_id = db.execute('INSERT INTO topic_merge_requests(applicant_id,source_id,target_id,statement,created_at) VALUES(?,?,?,?,?)', (user['id'], data.source_id, data.target_id, data.statement, now())).lastrowid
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
        merge_target(db, applicant, row['source_id'], row['target_id'])
        from .topics import merge_topic
        from ..schemas import TopicMerge
        merge_topic(row['source_id'], TopicMerge(target_topic_id=row['target_id']), user, db)
    status = 'approved' if data.approve else 'rejected'
    db.execute('UPDATE topic_merge_requests SET status=?,reviewer_id=?,reason=?,reviewed_at=? WHERE id=?', (status, user['id'], data.reason, now(), request_id))
    record(db, user, 'merge.' + status, f'{request_id}: {data.reason}', topic_id=row['target_id'])
    notify(db, row['applicant_id'], '主题合并申请' + ('已通过' if data.approve else '未通过') + '：' + data.reason)
    return {'ok': True}
