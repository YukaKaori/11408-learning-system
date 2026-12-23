ALTER TABLE user_preferences
    ADD COLUMN xiaotuan_color VARCHAR(16) NOT NULL DEFAULT 'pink'
        COMMENT 'Xiaotuan avatar: pink | lemon | iris';
