package com.supplychainai.riskai.news;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

import org.jsoup.Jsoup;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ai.document.Document;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.dataformat.xml.XmlMapper;
import com.fasterxml.jackson.dataformat.xml.annotation.JacksonXmlElementWrapper;
import com.fasterxml.jackson.dataformat.xml.annotation.JacksonXmlProperty;
import com.supplychainai.riskai.news.internal.NewsApiData;

@Service
public class NewsService {

    private static final Logger log = LoggerFactory.getLogger(NewsService.class);

    private final XmlMapper xmlMapper = new XmlMapper();
    private final NewsApiData newsApiData;
    private final RestClient restClient;
    private final ApplicationEventPublisher eventPublisher;
    private final int maxAgeDays;

    @Autowired
    public NewsService(
            NewsApiData newsApiData,
            ApplicationEventPublisher eventPublisher,
            @Value("${app.news.max-age-days:30}") int maxAgeDays) {
        this.newsApiData = newsApiData;
        this.eventPublisher = eventPublisher;
        this.maxAgeDays = maxAgeDays > 0 ? maxAgeDays : 30;
        this.restClient = RestClient.create(newsApiData.url());
    }

    public NewsService(NewsApiData newsApiData, ApplicationEventPublisher eventPublisher) {
        this(newsApiData, eventPublisher, 30);
    }

    public Rss getResponse(String query) {
        String effectiveQuery = withWhenOperator(query, maxAgeDays);
        return restClient.get()
                .uri(uriBuilder -> uriBuilder
                        .queryParam("q", effectiveQuery)
                        .queryParam("hl", "en-IN")
                        .queryParam("gl", "IN")
                        .queryParam("ceid", "IN:en")
                        .build()
                )
                .header("User-Agent", "Mozilla/5.0")
                .header("Accept", "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8")
                .exchange((request, response) -> {
                    String body = new String(response.getBody().readAllBytes(), StandardCharsets.UTF_8);
                    String trimmed = body.trim();
                    if (!response.getStatusCode().is2xxSuccessful()
                            || (!trimmed.startsWith("<?xml") && !trimmed.startsWith("<rss"))) {
                        log.warn("Non-RSS response from news feed (status={}, query='{}', prefix='{}')",
                                response.getStatusCode(), effectiveQuery,
                                trimmed.substring(0, Math.min(120, trimmed.length())));
                        return new Rss(null);
                    }
                    Rss rss = xmlMapper.readValue(body, Rss.class);
                    if (rss != null && rss.channel() != null && rss.channel().item() != null) {
                        filterRecentArticles(rss.channel().item(), Instant.now(), maxAgeDays);
                    }
                    return rss;
                });
    }

    public static String withWhenOperator(String query, int maxAgeDays) {
        String trimmed = query == null ? "" : query.trim();
        if (trimmed.isEmpty() || trimmed.toLowerCase(Locale.ROOT).contains("when:")) {
            return trimmed;
        }
        return trimmed + " when:" + maxAgeDays + "d";
    }

    public static void filterRecentArticles(List<Articles> items, Instant now, int maxAgeDays) {
        if (items == null || items.isEmpty()) {
            return;
        }
        Instant cutoff = now.minus(Duration.ofDays(maxAgeDays));
        DateTimeFormatter formatter = DateTimeFormatter.RFC_1123_DATE_TIME;
        items.removeIf(article -> !isWithinMaxAge(article.pubDate(), cutoff, formatter));
    }

    public static boolean isWithinMaxAge(String pubDate, Instant cutoff, DateTimeFormatter formatter) {
        if (pubDate == null || pubDate.isBlank()) {
            return false;
        }
        try {
            ZonedDateTime parsed = ZonedDateTime.parse(pubDate.trim(), formatter);
            return !parsed.toInstant().isBefore(cutoff);
        } catch (DateTimeParseException e) {
            return false;
        }
    }

    private Document toDocument(Articles articles) {
        String cleanDescription = Jsoup.parse(articles.description()).text();
        String content = articles.title() + "\n" + cleanDescription;
        return new Document.Builder()
                .text(content)
                .metadata("Published date", articles.pubDate())
                .build();
    }

    public List<Document> getDocuments(String query) {
        Rss rss = getResponse(query);
        if (rss == null || rss.channel() == null || rss.channel().item() == null) {
            eventPublisher.publishEvent(new NewsArticlesFetchedEvent(query, 0));
            return new ArrayList<>();
        }
        List<Document> documents = rss.channel().item().stream().map(this::toDocument).toList();
        eventPublisher.publishEvent(new NewsArticlesFetchedEvent(query, documents.size()));
        return documents;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Rss(Channel channel) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Channel(
            @JacksonXmlElementWrapper(useWrapping = false)
            @JacksonXmlProperty(localName = "item")
            List<Articles> item
    ) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Articles(
            String title,
            String pubDate,
            String description
    ) {}
}
