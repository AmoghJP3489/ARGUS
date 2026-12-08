package com.supplychainai.riskai.risk;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.time.Instant;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import com.supplychainai.riskai.news.NewsService;
import com.supplychainai.riskai.news.NewsService.Articles;
import com.supplychainai.riskai.risk.RiskService.Query;

class NewsAndQueryFilterTest {

    @Test
    @DisplayName("filterRecentArticles keeps only articles within app.news.max-age-days and drops older or unparseable dates")
    void filtersArticlesOlderThanMaxAgeDays() {
        Instant now = Instant.parse("2026-12-07T12:00:00Z");
        DateTimeFormatter fmt = DateTimeFormatter.RFC_1123_DATE_TIME;

        String recent5d = fmt.format(ZonedDateTime.ofInstant(now, ZoneOffset.UTC).minusDays(5));
        String boundary30d = fmt.format(ZonedDateTime.ofInstant(now, ZoneOffset.UTC).minusDays(30));
        String old31d = fmt.format(ZonedDateTime.ofInstant(now, ZoneOffset.UTC).minusDays(31));
        String oldJuly = "Wed, 08 Jul 2026 07:00:00 GMT";

        List<Articles> items = new ArrayList<>(List.of(
                new Articles("Recent 5d", recent5d, "desc"),
                new Articles("Boundary 30d", boundary30d, "desc"),
                new Articles("Old 31d", old31d, "desc"),
                new Articles("Old July", oldJuly, "desc"),
                new Articles("Bad Date", "not-a-date", "desc")));

        NewsService.filterRecentArticles(items, now, 30);

        assertEquals(2, items.size());
        assertEquals("Recent 5d", items.get(0).title());
        assertEquals("Boundary 30d", items.get(1).title());
        assertEquals("Kodagu coffee beans when:30d", NewsService.withWhenOperator("Kodagu coffee beans", 30));
    }

    @Test
    @DisplayName("normalizeAndDeduplicateQueries trims, deduplicates case-insensitively, collapses repeated words, and caps at 10")
    void deduplicatesAndCollapsesRepeatedWords() {
        List<Query> raw = List.of(
                new Query("  India India coffee beans import embargo  "),
                new Query("india coffee beans import embargo"),
                new Query("Kodagu   Kodagu port congestion"),
                new Query("Karnataka trucking strike"),
                new Query("KARNATAKA TRUCKING STRIKE "),
                new Query("Q4"),
                new Query("Q5"),
                new Query("Q6"),
                new Query("Q7"),
                new Query("Q8"),
                new Query("Q9"),
                new Query("Q10"),
                new Query("Q11"),
                new Query("Q12"));

        List<Query> cleaned = RiskService.normalizeAndDeduplicateQueries(raw);

        assertEquals(10, cleaned.size());
        assertEquals("India coffee beans import embargo", cleaned.get(0).query());
        assertEquals("Kodagu port congestion", cleaned.get(1).query());
        assertEquals("Karnataka trucking strike", cleaned.get(2).query());
        assertEquals("Q10", cleaned.get(9).query());
    }
}
