export interface Person {
  is_organizer?: boolean;
  organization?: string;
  organizer_title?: string;
  organizations?: { organization: string; title: string }[];
  id: number;
  name: string;
  dept?: string;
  year?: string;
  bio?: string;
  tags?: string[];
  avatar_url?: string | null;
}
export interface User extends Person {
  profile_complete: boolean;
  resources?: ResourceItem[];
  email: string;
  verified: boolean;
  banned: boolean;
  searchable: boolean;
  public_posts: boolean;
  public_teams: boolean;
  is_admin: boolean;
  avatar_url?: string | null;
}
export interface Role {
  academic_mismatch?: string;
  accepting: boolean;
  application_count: number;
  id: number;
  name: string;
  grades?: string[];
  schools?: string[];
  capacity: number;
  accepted: number;
  description: string;
  tags: string[];
}
export interface InformationItem {
  title: string;
  type: 'text' | 'link' | 'attachment';
  content: string;
  attachment_id: number | null;
}
export interface ResourceItem extends Omit<InformationItem, 'type'> {
  type: 'link' | 'attachment';
  filename?: string;
}
export interface Extras {
  items: InformationItem[];
  contact: string;
  eventIntro: string;
  mentor: string;
  outcome: string;
  activityLink: string;
  attachmentInfo: string;
  attachmentLink: string;
}
export interface Post {
  my_applications?: { id: number; role_id: number; status: 'pending' | 'accepted' }[];
  taken_down?: boolean;
  interaction_paused?: boolean;
  unavailable?: boolean;
  id: number;
  owner_id: number;
  title: string;
  category: string;
  topic_id?: number | null;
  topic_name?: string;
  topic_period?: string;
  topic_status?: 'active' | 'archived' | 'merged' | null;
  description: string;
  tags: string[];
  place: string;
  deadline: string;
  event_time: string;
  extras: Partial<Extras>;
  attachment: { id: number; filename: string; size: number } | null;
  attachments?: { id: number; filename: string; size: number }[];
  created_at: string;
  updated_at: string;
  status: 'open' | 'ended';
  end_reason?: string;
  owner: Person;
  roles: Role[];
  pending_count: number;
  is_favorite: boolean;
}
export interface SearchSuggestion {
  type: 'post' | 'topic' | 'category' | 'tag' | 'query';
  id?: number;
  label: string;
  description?: string;
}
export interface Application {
  resources: ResourceItem[];
  id: number;
  post_id: number;
  role_id: number;
  user_id: number;
  applicant_name: string;
  applicant_avatar_url?: string | null;
  owner_id: number;
  owner_name: string;
  owner_avatar_url?: string | null;
  role_name: string;
  title: string;
  post_status: string;
  post_paused?: boolean;
  status: string;
  message: string;
  experience: string;
  portfolio: string;
  reason: string;
  reapply_banned: boolean;
  created_at: string;
  events: { status: string; reason: string; created_at: string }[];
}
export interface RoleInput {
  id?: number;
  accepting?: boolean;
  accepted?: number;
  application_count?: number;
  name: string;
  grades?: string[];
  schools?: string[];
  capacity: number;
  description: string;
  tags: string[];
}
export interface PostInput {
  title: string;
  category: string;
  topic_id?: number | null;
  topic_name?: string | null;
  topic_period?: string | null;
  topic_description?: string;
  topic_resources?: ResourceItem[];
  description: string;
  place: string;
  deadline: string;
  event_time: string;
  tags: string[];
  extras: Partial<Extras>;
  attachment_id?: number | null;
  attachment_name?: string;
  roles: RoleInput[];
}
export interface TopicSummary {
  description: string;
  official_url: string;
  resources?: ResourceItem[];
  organization_id?: number | null;
  certification: '' | 'platform' | 'organizer';
  certified_at: string | null;
  organization: string;
  id: number;
  category: string;
  name: string;
  period: string;
  status: 'active' | 'archived' | 'merged';
  merged_into_id: number | null;
  recruitment_count: number;
  open_positions: number;
  favorite_count: number;
  latest_at: string | null;
  heat_score?: number;
}
export interface TopicAdminEditInput {
  name?: string;
  category?: string;
  period?: string;
  description?: string;
}
export interface TopicPageData {
  can_edit: boolean;
  can_request_merge: boolean;
  can_claim: boolean;
  maintenance_status: 'unassigned' | 'maintained' | 'unmaintained';
  organizer: { id: number; name: string } | null;
  topic: TopicSummary;
  merged_into_id: number | null;
  recruitment_count: number;
  posts: Post[];
  merged_sources?: TopicSummary[];
}
export interface Draft {
  id: number;
  payload: PostInput;
  updated_at: string;
}
export interface Notice {
  kind?: string;
  target_path?: string;
  actor_id?: number | null;
  id: number;
  body: string;
  post_id: number | null;
  is_read: boolean;
  created_at: string;
}
export interface Message {
  id: number;
  sender_id: number;
  recipient_id: number;
  body: string;
  attachment_filename: string | null;
  created_at: string;
  recalled_at?: string | null;
}
export interface ChatSummary {
  id: number;
  post_id: number;
  title: string;
  post_status: 'open' | 'ended';
  read_only: boolean;
  dissolved_at: string | null;
  retention_until: string | null;
  created_at: string | null;
  last_id: number | null;
  last_body: string | null;
  last_at: string | null;
  last_sender_id: number | null;
  last_sender_name: string | null;
  last_recalled_at: string | null;
  unread_count: number;
}
export interface ChatMember {
  id: number;
  name: string;
  avatar_url?: string | null;
  is_owner: boolean;
  role_name?: string;
  muted: boolean;
  left: boolean;
}
export interface ChatInfo {
  id: number;
  post_id: number;
  title: string;
  post_status: 'open' | 'ended';
  owner: { id: number; name: string };
  created_at: string;
  full_at: string | null;
  scatter_at: string | null;
  dissolved_at: string | null;
  read_only: boolean;
  dissolved: boolean;
  dissolved_by_name: string | null;
  retention_until: string | null;
  members: ChatMember[];
  can_send: boolean;
  can_delete: boolean;
  is_owner: boolean;
  muted?: boolean;
  history_after_id?: number;
  last_read_id?: number;
}
export interface ChatMessage {
  id: number;
  sender_id: number;
  sender_name: string;
  body: string;
  attachment_filename: string | null;
  created_at: string;
  recalled_at?: string | null;
}
export interface CommonChat {
  chat_id: number;
  post_id: number;
  title: string;
}
