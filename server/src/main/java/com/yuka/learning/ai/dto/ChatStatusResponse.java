package com.yuka.learning.ai.dto;

/** Configuration is a local check. Only a completed answer counts as recent evidence. */
public record ChatStatusResponse(boolean configured, Long lastSuccessAt) {}
