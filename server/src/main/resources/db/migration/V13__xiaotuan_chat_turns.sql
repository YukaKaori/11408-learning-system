-- Existing history has no request id. Multiple NULLs are valid in a unique index.
-- Each identified turn has one question and one reusable reply, even after retry.
ALTER TABLE ai_messages
    ADD COLUMN request_id VARCHAR(36) NULL,
    ADD COLUMN attempt INT NULL,
    ADD COLUMN issue_code INT NULL,
    ADD UNIQUE KEY uq_ai_turn_role (user_id, conversation_id, request_id, role);
