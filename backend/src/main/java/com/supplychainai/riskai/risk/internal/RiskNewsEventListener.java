package com.supplychainai.riskai.risk.internal;

import com.supplychainai.riskai.news.NewsArticlesFetchedEvent;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

@Component
public class RiskNewsEventListener {

    private static final Logger log = LoggerFactory.getLogger(RiskNewsEventListener.class);

    @Async
    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT, fallbackExecution = true)
    public void onNewsArticlesFetched(NewsArticlesFetchedEvent event) {
        log.info("Risk module received NewsArticlesFetchedEvent: query='{}', count={}",
                event.query(), event.articleCount());
    }
}
