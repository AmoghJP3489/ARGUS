package com.supplychainai.riskai.news;

import java.util.List;
import java.util.concurrent.CompletableFuture;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ai.document.Document;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;

@Service
public class RssAsyncService {

    private static final Logger log = LoggerFactory.getLogger(RssAsyncService.class);
    private final NewsService newsService;

    public RssAsyncService(NewsService newsService) {
        this.newsService = newsService;
    }

    @Async("RssExecutor")
    public CompletableFuture<List<Document>> fetch(String query) {
        log.debug("Async Thread: {} fetching news for query: {}", Thread.currentThread().getName(), query);
        List<Document> documents = newsService.getDocuments(query);
        return CompletableFuture.completedFuture(documents);
    }
}
