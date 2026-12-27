package com.yuka.learning.ai.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.yuka.learning.ai.entity.AiMessage;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDateTime;

public interface AiMessageMapper extends BaseMapper<AiMessage> {
    @Select("""
            SELECT MAX(m.updated_at) FROM ai_messages m
            JOIN ai_conversations c ON c.id = m.conversation_id AND c.user_id = m.user_id
            WHERE m.user_id = #{userId} AND m.deleted = 0 AND c.deleted = 0
              AND m.role = 1 AND m.request_id IS NOT NULL AND m.issue_code IS NULL
              AND m.truncated = 0 AND m.content <> ''
            """)
    LocalDateTime lastSuccessfulReply(@Param("userId") Long userId);
}
