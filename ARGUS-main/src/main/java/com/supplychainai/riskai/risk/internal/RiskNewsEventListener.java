package com.supplychainai.riskai.risk.internal;

import com.supplychainai.riskai.news.NewsArticlesFetchedEvent;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.modulith.events.ApplicationModuleListener;
import org.springframework.stereotype.Component;

@Component
public class RiskNewsEventListener {

    private static final Logger log = LoggerFactory.getLogger(RiskNewsEventListener.class);

    @ApplicationModuleListener
    public void onNewsArticlesFetched(NewsArticlesFetchedEvent event) {
        log.info("Risk module received NewsArticlesFetchedEvent: query='{}', count={}",
                event.query(), event.articleCount());
    }
}
