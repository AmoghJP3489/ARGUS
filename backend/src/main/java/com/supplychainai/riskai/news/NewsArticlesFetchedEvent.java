package com.supplychainai.riskai.news;

import java.time.Instant;

public record NewsArticlesFetchedEvent(
        String query,
        int articleCount,
        Instant timestamp
) {
    public NewsArticlesFetchedEvent(String query, int articleCount) {
        this(query, articleCount, Instant.now());
    }
}
