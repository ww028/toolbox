-- 服务器版清单分享：只存 token 的 SHA-256，公开链接本身是唯一凭证
ALTER TABLE checklist ADD COLUMN share_token_hash CHAR(64) NULL;
ALTER TABLE checklist ADD UNIQUE KEY uk_checklist_share_token (share_token_hash);
