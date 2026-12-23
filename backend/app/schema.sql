-- MySQL 8.4 / InnoDB. UTF-8 data and original primary keys are preserved.

SET FOREIGN_KEY_CHECKS=0;

CREATE TABLE IF NOT EXISTS `schema_version` (
 `version` BIGINT NOT NULL,
 PRIMARY KEY(`version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `users` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `email` VARCHAR(254) NOT NULL,
 `password_hash` LONGTEXT NOT NULL,
 `name` LONGTEXT NOT NULL,
 `dept` LONGTEXT NOT NULL DEFAULT (''),
 `year` LONGTEXT NOT NULL DEFAULT (''),
 `bio` LONGTEXT NOT NULL DEFAULT (''),
 `tags` LONGTEXT NOT NULL DEFAULT ('[]'),
 `resources` LONGTEXT NOT NULL DEFAULT ('[]'),
 `verified` BIGINT NOT NULL DEFAULT 0,
 `banned` BIGINT NOT NULL DEFAULT 0,
 `searchable` BIGINT NOT NULL DEFAULT 1,
 `public_posts` BIGINT NOT NULL DEFAULT 1,
 `public_teams` BIGINT NOT NULL DEFAULT 0,
 `avatar_path` LONGTEXT NOT NULL DEFAULT (''),
 `is_admin` BIGINT NOT NULL DEFAULT 0,
 `deleted_at` LONGTEXT,
 `is_organizer` BIGINT NOT NULL DEFAULT 0,
 `organization` LONGTEXT NOT NULL DEFAULT (''),
 `organizer_title` LONGTEXT NOT NULL DEFAULT (''),
 `organizer_expires_at` LONGTEXT,
 PRIMARY KEY(`id`),
 UNIQUE KEY `unique_22` (`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `sessions` (
 `token_hash` VARCHAR(64) NOT NULL,
 `user_id` BIGINT NOT NULL,
 `expires_at` LONGTEXT NOT NULL,
 PRIMARY KEY(`token_hash`),
 FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `login_attempts` (
 `email` VARCHAR(254) NOT NULL,
 `attempts` BIGINT NOT NULL,
 `reset_at` LONGTEXT NOT NULL,
 PRIMARY KEY(`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `categories` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `name` VARCHAR(40) NOT NULL,
 PRIMARY KEY(`id`),
 UNIQUE KEY `unique_3` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `topics` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `category` VARCHAR(40) NOT NULL,
 `name` VARCHAR(200) NOT NULL,
 `period` VARCHAR(120) NOT NULL,
 `normalized_name` VARCHAR(200) NOT NULL,
 `normalized_period` VARCHAR(120) NOT NULL,
 `status` VARCHAR(200) NOT NULL DEFAULT 'active',
 `merged_into_id` BIGINT,
 `created_by` BIGINT,
 `created_at` LONGTEXT NOT NULL,
 `updated_at` LONGTEXT NOT NULL,
 `description` LONGTEXT NOT NULL DEFAULT (''),
 `official_url` LONGTEXT NOT NULL DEFAULT (''),
 `manager_id` BIGINT,
 `certification` LONGTEXT NOT NULL DEFAULT (''),
 `certified_at` LONGTEXT,
 `certified_by` BIGINT,
 `organization_key` LONGTEXT NOT NULL DEFAULT (''),
 `organization_label` LONGTEXT NOT NULL DEFAULT (''),
 `resources_json` LONGTEXT NOT NULL DEFAULT ('[]'),
 `organization_id` BIGINT,
 PRIMARY KEY(`id`),
 KEY `topics_category_status` (`category`,`status`,`name`,`period`),
 `_topic_canonical_key` TINYINT GENERATED ALWAYS AS (CASE WHEN status<>'merged' THEN 1 ELSE NULL END) STORED,
 UNIQUE KEY `topic_canonical_key` (`category`,`normalized_name`,`normalized_period`,`_topic_canonical_key`),
 CHECK (status IN ('active','archived','merged')),
 FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`certified_by`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`manager_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`merged_into_id`) REFERENCES `topics` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`category`) REFERENCES `categories` (`name`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `topic_aliases` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `topic_id` BIGINT NOT NULL,
 `category` VARCHAR(40) NOT NULL,
 `name` LONGTEXT NOT NULL,
 `period` LONGTEXT NOT NULL,
 `normalized_name` VARCHAR(200) NOT NULL,
 `normalized_period` VARCHAR(120) NOT NULL,
 `created_at` LONGTEXT NOT NULL,
 PRIMARY KEY(`id`),
 KEY `topic_alias_target` (`topic_id`),
 UNIQUE KEY `unique_10` (`category`,`normalized_name`,`normalized_period`),
 FOREIGN KEY (`category`) REFERENCES `categories` (`name`) ON DELETE NO ACTION,
 FOREIGN KEY (`topic_id`) REFERENCES `topics` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `posts` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `owner_id` BIGINT NOT NULL,
 `title` LONGTEXT NOT NULL,
 `category` VARCHAR(40) NOT NULL,
 `description` LONGTEXT NOT NULL,
 `tags` LONGTEXT NOT NULL DEFAULT ('[]'),
 `place` LONGTEXT NOT NULL DEFAULT (''),
 `deadline` LONGTEXT NOT NULL,
 `event_time` LONGTEXT NOT NULL DEFAULT (''),
 `extras` LONGTEXT NOT NULL DEFAULT ('{}'),
 `topic_id` BIGINT,
 `status` VARCHAR(200) NOT NULL DEFAULT 'open',
 `end_reason` LONGTEXT,
 `created_at` VARCHAR(200) NOT NULL,
 `updated_at` LONGTEXT NOT NULL,
 `taken_down` BIGINT NOT NULL DEFAULT 0,
 PRIMARY KEY(`id`),
 KEY `posts_topic_status_created` (`topic_id`,`status`,`created_at`),
 CHECK (status IN ('open','ended')),
 FOREIGN KEY (`topic_id`) REFERENCES `topics` (`id`) ON DELETE SET NULL,
 FOREIGN KEY (`category`) REFERENCES `categories` (`name`) ON DELETE NO ACTION,
 FOREIGN KEY (`owner_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `roles` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `post_id` BIGINT NOT NULL,
 `name` LONGTEXT NOT NULL,
 `capacity` BIGINT NOT NULL,
 `description` LONGTEXT NOT NULL DEFAULT (''),
 `tags` LONGTEXT NOT NULL DEFAULT ('[]'),
 `accepting` BIGINT NOT NULL DEFAULT 1,
 `grades` LONGTEXT NOT NULL DEFAULT ('[]'),
 `schools` LONGTEXT NOT NULL DEFAULT ('[]'),
 PRIMARY KEY(`id`),
 KEY `roles_post` (`post_id`),
 CHECK (capacity>0),
 FOREIGN KEY (`post_id`) REFERENCES `posts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `post_embeddings` (
 `post_id` BIGINT NOT NULL,
 `model_key` LONGTEXT NOT NULL,
 `source` LONGTEXT NOT NULL,
 `vector` LONGBLOB NOT NULL,
 PRIMARY KEY(`post_id`),
 FOREIGN KEY (`post_id`) REFERENCES `posts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `applications` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `post_id` BIGINT NOT NULL,
 `role_id` BIGINT NOT NULL,
 `user_id` BIGINT NOT NULL,
 `status` VARCHAR(200) NOT NULL DEFAULT 'pending',
 `message` LONGTEXT NOT NULL DEFAULT (''),
 `experience` LONGTEXT NOT NULL DEFAULT (''),
 `portfolio` LONGTEXT NOT NULL DEFAULT (''),
 `resources` LONGTEXT NOT NULL DEFAULT ('[]'),
 `reason` LONGTEXT NOT NULL DEFAULT (''),
 `created_at` LONGTEXT NOT NULL,
 `updated_at` LONGTEXT NOT NULL,
 PRIMARY KEY(`id`),
 KEY `post_applications` (`post_id`,`status`),
 `_one_accepted_post` TINYINT GENERATED ALWAYS AS (CASE WHEN status='accepted' THEN 1 ELSE NULL END) STORED,
 UNIQUE KEY `one_accepted_post` (`post_id`,`user_id`,`_one_accepted_post`),
 `_one_pending_role` TINYINT GENERATED ALWAYS AS (CASE WHEN status='pending' THEN 1 ELSE NULL END) STORED,
 UNIQUE KEY `one_pending_role` (`role_id`,`user_id`,`_one_pending_role`),
 CHECK (status IN ('pending','accepted','rejected','withdrawn','expired')),
 FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`role_id`) REFERENCES `roles` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`post_id`) REFERENCES `posts` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `application_bans` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `post_id` BIGINT NOT NULL,
 `user_id` BIGINT NOT NULL,
 `reason` LONGTEXT NOT NULL DEFAULT (''),
 `created_at` LONGTEXT NOT NULL,
 PRIMARY KEY(`id`),
 KEY `application_bans_user` (`user_id`),
 UNIQUE KEY `unique_7` (`post_id`,`user_id`),
 FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`post_id`) REFERENCES `posts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `application_events` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `application_id` BIGINT NOT NULL,
 `actor_id` BIGINT,
 `status` LONGTEXT NOT NULL,
 `reason` LONGTEXT NOT NULL,
 `created_at` LONGTEXT NOT NULL,
 PRIMARY KEY(`id`),
 FOREIGN KEY (`actor_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`application_id`) REFERENCES `applications` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `drafts` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `user_id` BIGINT NOT NULL,
 `payload` LONGTEXT NOT NULL,
 `updated_at` LONGTEXT NOT NULL,
 PRIMARY KEY(`id`),
 FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `attachments` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `owner_id` BIGINT NOT NULL,
 `post_id` BIGINT,
 `filename` LONGTEXT NOT NULL,
 `content_type` LONGTEXT NOT NULL,
 `content` LONGBLOB NOT NULL,
 `created_at` LONGTEXT NOT NULL,
 PRIMARY KEY(`id`),
 KEY `attachments_post` (`post_id`),
 FOREIGN KEY (`post_id`) REFERENCES `posts` (`id`) ON DELETE CASCADE,
 FOREIGN KEY (`owner_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `profile_attachments` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `owner_id` BIGINT NOT NULL,
 `filename` LONGTEXT NOT NULL,
 `content_type` LONGTEXT NOT NULL,
 `content` LONGBLOB NOT NULL,
 `created_at` LONGTEXT NOT NULL,
 PRIMARY KEY(`id`),
 KEY `profile_attachments_owner` (`owner_id`),
 FOREIGN KEY (`owner_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `application_attachments` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `owner_id` BIGINT NOT NULL,
 `application_id` BIGINT,
 `filename` LONGTEXT NOT NULL,
 `content_type` LONGTEXT NOT NULL,
 `content` LONGBLOB NOT NULL,
 `created_at` LONGTEXT NOT NULL,
 PRIMARY KEY(`id`),
 KEY `application_attachments_application` (`application_id`),
 KEY `application_attachments_owner` (`owner_id`),
 FOREIGN KEY (`application_id`) REFERENCES `applications` (`id`) ON DELETE CASCADE,
 FOREIGN KEY (`owner_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `favorites` (
 `user_id` BIGINT NOT NULL,
 `post_id` BIGINT NOT NULL,
 PRIMARY KEY(`user_id`,`post_id`),
 FOREIGN KEY (`post_id`) REFERENCES `posts` (`id`) ON DELETE CASCADE,
 FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `notices` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `user_id` BIGINT NOT NULL,
 `body` LONGTEXT NOT NULL,
 `post_id` BIGINT,
 `is_read` BIGINT NOT NULL DEFAULT 0,
 `created_at` LONGTEXT NOT NULL,
 `actor_id` BIGINT,
 `event_key` VARCHAR(64),
 `kind` LONGTEXT NOT NULL DEFAULT ('business'),
 `target_path` LONGTEXT NOT NULL DEFAULT (''),
 PRIMARY KEY(`id`),
 UNIQUE KEY `notice_event_key` (`user_id`,`event_key`),
 FOREIGN KEY (`actor_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`post_id`) REFERENCES `posts` (`id`) ON DELETE SET NULL,
 FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `messages` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `sender_id` BIGINT NOT NULL,
 `recipient_id` BIGINT NOT NULL,
 `body` LONGTEXT NOT NULL,
 `is_read` BIGINT NOT NULL DEFAULT 0,
 `created_at` LONGTEXT NOT NULL,
 `recalled_at` LONGTEXT,
 `client_id` VARCHAR(200),
 PRIMARY KEY(`id`),
 UNIQUE KEY `message_request_key` (`sender_id`,`client_id`),
 KEY `inbox` (`recipient_id`,`sender_id`,`id`),
 CHECK (sender_id<>recipient_id),
 FOREIGN KEY (`recipient_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`sender_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `message_attachments` (
 `message_id` BIGINT NOT NULL,
 `filename` LONGTEXT NOT NULL,
 `content` LONGBLOB NOT NULL,
 PRIMARY KEY(`message_id`),
 FOREIGN KEY (`message_id`) REFERENCES `messages` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `email_codes` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `email` VARCHAR(254) NOT NULL,
 `purpose` VARCHAR(200) NOT NULL,
 `code_hash` LONGTEXT NOT NULL,
 `user_id` BIGINT,
 `expires_at` LONGTEXT NOT NULL,
 `attempts` BIGINT NOT NULL DEFAULT 0,
 `consumed` BIGINT NOT NULL DEFAULT 0,
 `created_at` LONGTEXT NOT NULL,
 PRIMARY KEY(`id`),
 KEY `email_code_lookup` (`email`,`purpose`,`consumed`),
 CHECK (purpose IN ('verify','reset','register')),
 FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `admin_actions` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `admin_id` BIGINT NOT NULL,
 `target_user_id` BIGINT NOT NULL,
 `action` LONGTEXT NOT NULL,
 `reason` LONGTEXT NOT NULL DEFAULT (''),
 `created_at` LONGTEXT NOT NULL,
 PRIMARY KEY(`id`),
 CHECK (action IN ('ban','unban')),
 FOREIGN KEY (`target_user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`admin_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `admin_post_actions` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `admin_id` BIGINT NOT NULL,
 `post_id` BIGINT NOT NULL,
 `action` LONGTEXT NOT NULL,
 `reason` LONGTEXT NOT NULL DEFAULT (''),
 `created_at` LONGTEXT NOT NULL,
 PRIMARY KEY(`id`),
 CHECK (action IN ('takedown','restore')),
 FOREIGN KEY (`post_id`) REFERENCES `posts` (`id`) ON DELETE CASCADE,
 FOREIGN KEY (`admin_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `group_chats` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `post_id` BIGINT NOT NULL,
 `dissolved_by` BIGINT,
 `dissolved_at` LONGTEXT,
 `read_only` BIGINT NOT NULL DEFAULT 0,
 `retention_until` VARCHAR(200),
 `full_at` LONGTEXT,
 `created_at` LONGTEXT NOT NULL,
 PRIMARY KEY(`id`),
 KEY `group_chats_retention` (`retention_until`),
 UNIQUE KEY `unique_10` (`post_id`),
 FOREIGN KEY (`dissolved_by`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`post_id`) REFERENCES `posts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `chat_members` (
 `chat_id` BIGINT NOT NULL,
 `user_id` BIGINT NOT NULL,
 `history_after_id` BIGINT NOT NULL DEFAULT 0,
 `last_read_id` BIGINT NOT NULL DEFAULT 0,
 `muted` BIGINT NOT NULL DEFAULT 0,
 `role_name` LONGTEXT NOT NULL DEFAULT (''),
 `deleted_at` LONGTEXT,
 PRIMARY KEY(`chat_id`,`user_id`),
 KEY `chat_members_user` (`user_id`),
 FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`chat_id`) REFERENCES `group_chats` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `chat_message_deletions` (
 `chat_id` BIGINT NOT NULL,
 `user_id` BIGINT NOT NULL,
 `message_id` BIGINT NOT NULL,
 `created_at` LONGTEXT NOT NULL,
 PRIMARY KEY(`chat_id`,`user_id`,`message_id`),
 FOREIGN KEY (`message_id`) REFERENCES `chat_messages` (`id`) ON DELETE CASCADE,
 FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`chat_id`) REFERENCES `group_chats` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `chat_messages` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `chat_id` BIGINT NOT NULL,
 `sender_id` BIGINT NOT NULL,
 `body` LONGTEXT NOT NULL,
 `client_id` VARCHAR(200),
 `created_at` LONGTEXT NOT NULL,
 `recalled_at` LONGTEXT,
 PRIMARY KEY(`id`),
 UNIQUE KEY `chat_message_request_key` (`chat_id`,`sender_id`,`client_id`),
 KEY `chat_messages_chat` (`chat_id`,`id`),
 FOREIGN KEY (`sender_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`chat_id`) REFERENCES `group_chats` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `chat_message_attachments` (
 `message_id` BIGINT NOT NULL,
 `filename` LONGTEXT NOT NULL,
 `content` LONGBLOB NOT NULL,
 PRIMARY KEY(`message_id`),
 FOREIGN KEY (`message_id`) REFERENCES `chat_messages` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `organizations` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `name` LONGTEXT NOT NULL,
 `name_key` VARCHAR(200) NOT NULL,
 `legacy_key` VARCHAR(200) NOT NULL,
 PRIMARY KEY(`id`),
 KEY `organizations_name_key` (`name_key`),
 UNIQUE KEY `unique_6` (`legacy_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `organizer_requests` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `user_id` BIGINT NOT NULL,
 `organization` LONGTEXT NOT NULL,
 `organization_key` VARCHAR(200) NOT NULL,
 `title` LONGTEXT NOT NULL,
 `statement` LONGTEXT NOT NULL,
 `proof_url` LONGTEXT NOT NULL DEFAULT (''),
 `filename` LONGTEXT,
 `content` LONGBLOB,
 `status` LONGTEXT NOT NULL DEFAULT ('pending'),
 `reviewer_id` BIGINT,
 `reason` LONGTEXT NOT NULL DEFAULT (''),
 `created_at` LONGTEXT NOT NULL,
 `reviewed_at` LONGTEXT,
 `organization_id` BIGINT,
 `new_organization` BIGINT NOT NULL DEFAULT 0,
 PRIMARY KEY(`id`),
 `_organizer_pending_organization` TINYINT GENERATED ALWAYS AS (CASE WHEN status='pending' THEN 1 ELSE NULL END) STORED,
 UNIQUE KEY `organizer_pending_organization` (`user_id`,`organization_key`,`new_organization`,`_organizer_pending_organization`),
 CHECK (status IN ('pending','approved','rejected')),
 FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`reviewer_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `organizer_identities` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `user_id` BIGINT NOT NULL,
 `organization_key` VARCHAR(200) NOT NULL,
 `organization` LONGTEXT NOT NULL,
 `title` LONGTEXT NOT NULL,
 `expires_at` LONGTEXT NOT NULL,
 `revoked_at` LONGTEXT,
 `organization_id` BIGINT,
 PRIMARY KEY(`id`),
 KEY `organizer_identity_organization` (`organization_id`),
 KEY `organizer_identity_org` (`organization_key`),
 UNIQUE KEY `unique_11` (`user_id`,`organization_key`),
 FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `topic_claim_requests` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `topic_id` BIGINT NOT NULL,
 `identity_id` BIGINT NOT NULL,
 `statement` LONGTEXT NOT NULL,
 `status` LONGTEXT NOT NULL DEFAULT ('pending'),
 `reviewer_id` BIGINT,
 `reason` LONGTEXT NOT NULL DEFAULT (''),
 `created_at` LONGTEXT NOT NULL,
 `reviewed_at` LONGTEXT,
 PRIMARY KEY(`id`),
 `_topic_claim_pending` TINYINT GENERATED ALWAYS AS (CASE WHEN status='pending' THEN 1 ELSE NULL END) STORED,
 UNIQUE KEY `topic_claim_pending` (`topic_id`,`identity_id`,`_topic_claim_pending`),
 CHECK (status IN ('pending','approved','rejected')),
 FOREIGN KEY (`reviewer_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`identity_id`) REFERENCES `organizer_identities` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`topic_id`) REFERENCES `topics` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `topic_merge_requests` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `applicant_id` BIGINT NOT NULL,
 `source_id` BIGINT NOT NULL,
 `target_id` BIGINT NOT NULL,
 `statement` LONGTEXT NOT NULL,
 `status` LONGTEXT NOT NULL DEFAULT ('pending'),
 `reviewer_id` BIGINT,
 `reason` LONGTEXT NOT NULL DEFAULT (''),
 `created_at` LONGTEXT NOT NULL,
 `reviewed_at` LONGTEXT,
 PRIMARY KEY(`id`),
 `_topic_merge_pending` TINYINT GENERATED ALWAYS AS (CASE WHEN status='pending' THEN 1 ELSE NULL END) STORED,
 UNIQUE KEY `topic_merge_pending` (`source_id`,`target_id`,`_topic_merge_pending`),
 CHECK (status IN ('pending','approved','rejected')),
 FOREIGN KEY (`reviewer_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`target_id`) REFERENCES `topics` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`source_id`) REFERENCES `topics` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`applicant_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `topic_merge_sources` (
 `request_id` BIGINT NOT NULL,
 `topic_id` BIGINT NOT NULL,
 PRIMARY KEY(`request_id`,`topic_id`),
 FOREIGN KEY (`topic_id`) REFERENCES `topics` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`request_id`) REFERENCES `topic_merge_requests` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `topic_attachments` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `owner_id` BIGINT NOT NULL,
 `topic_id` BIGINT,
 `filename` LONGTEXT NOT NULL,
 `content` LONGBLOB NOT NULL,
 `created_at` LONGTEXT NOT NULL,
 PRIMARY KEY(`id`),
 KEY `topic_attachments_topic` (`topic_id`),
 FOREIGN KEY (`topic_id`) REFERENCES `topics` (`id`) ON DELETE CASCADE,
 FOREIGN KEY (`owner_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `topic_identity_events` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `actor_id` BIGINT,
 `user_id` BIGINT,
 `topic_id` BIGINT,
 `action` LONGTEXT NOT NULL,
 `detail` LONGTEXT NOT NULL,
 `created_at` LONGTEXT NOT NULL,
 `organization_id` BIGINT,
 PRIMARY KEY(`id`),
 FOREIGN KEY (`organization_id`) REFERENCES `organizations` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`topic_id`) REFERENCES `topics` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`actor_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `blocks` (
 `blocker_id` BIGINT NOT NULL,
 `blocked_id` BIGINT NOT NULL,
 `created_at` LONGTEXT NOT NULL,
 PRIMARY KEY(`blocker_id`,`blocked_id`),
 CHECK (blocker_id<>blocked_id),
 FOREIGN KEY (`blocked_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`blocker_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `message_deletions` (
 `user_id` BIGINT NOT NULL,
 `message_id` BIGINT NOT NULL,
 `created_at` LONGTEXT NOT NULL,
 PRIMARY KEY(`user_id`,`message_id`),
 FOREIGN KEY (`message_id`) REFERENCES `messages` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `hidden_conversations` (
 `user_id` BIGINT NOT NULL,
 `peer_id` BIGINT NOT NULL,
 `through_id` BIGINT NOT NULL,
 PRIMARY KEY(`user_id`,`peer_id`),
 FOREIGN KEY (`peer_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `reports` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `reporter_id` BIGINT NOT NULL,
 `target_type` VARCHAR(200) NOT NULL,
 `target_id` BIGINT NOT NULL,
 `subject_user_id` BIGINT NOT NULL,
 `post_id` BIGINT,
 `subject_message_id` BIGINT,
 `reason` LONGTEXT NOT NULL,
 `target_summary` LONGTEXT NOT NULL,
 `status` LONGTEXT NOT NULL DEFAULT ('pending'),
 `resolution` LONGTEXT NOT NULL DEFAULT (''),
 `action` LONGTEXT NOT NULL DEFAULT (''),
 `admin_id` BIGINT,
 `created_at` LONGTEXT NOT NULL,
 `resolved_at` LONGTEXT,
 PRIMARY KEY(`id`),
 `_one_pending_report` TINYINT GENERATED ALWAYS AS (CASE WHEN status='pending' THEN 1 ELSE NULL END) STORED,
 UNIQUE KEY `one_pending_report` (`reporter_id`,`target_type`,`target_id`,`_one_pending_report`),
 CHECK (target_type IN ('post','message','chat_message')),
 CHECK (status IN ('pending','resolved','dismissed')),
 FOREIGN KEY (`admin_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`subject_user_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION,
 FOREIGN KEY (`reporter_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS `post_actions` (
 `id` BIGINT NOT NULL AUTO_INCREMENT,
 `admin_id` BIGINT NOT NULL,
 `post_id` BIGINT NOT NULL,
 `action` LONGTEXT NOT NULL,
 `reason` LONGTEXT NOT NULL,
 `created_at` LONGTEXT NOT NULL,
 PRIMARY KEY(`id`),
 CHECK (action IN ('take-down','restore')),
 FOREIGN KEY (`admin_id`) REFERENCES `users` (`id`) ON DELETE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

SET FOREIGN_KEY_CHECKS=1;

INSERT INTO schema_version(version) VALUES(3) ON DUPLICATE KEY UPDATE version=version;

CREATE TABLE IF NOT EXISTS realtime_events(
 connection_id BIGINT NOT NULL, uid BIGINT NOT NULL, kind VARCHAR(40) NOT NULL, subject BIGINT NOT NULL,
 PRIMARY KEY(connection_id,uid,kind,subject)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS transaction_mutex(
 id BIGINT PRIMARY KEY
) ENGINE=InnoDB;

INSERT INTO transaction_mutex(id) VALUES(1) ON DUPLICATE KEY UPDATE id=id;
