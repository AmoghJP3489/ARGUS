package com.supplychainai.riskai.risk;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import com.supplychainai.riskai.risk.internal.RiskAggregator;
import com.supplychainai.riskai.supplier.RiskLevel;

class RiskAggregatorTest {

    private final RiskAggregator aggregator = new RiskAggregator();

    private static RiskResponse article(String title, int score) {
        return new RiskResponse(title, score, RiskLevel.fromScore(score).name(), "reason");
    }

    @Test
    @DisplayName("No articles leaves the supplier at score 0 / LOW")
    void emptyAssessment() {
        RiskAggregator.SupplierRisk risk = aggregator.aggregate(List.of());

        assertEquals(0, risk.riskScore());
        assertEquals(RiskLevel.LOW, risk.riskLevel());
        assertEquals(0, risk.articleCount());
        assertNull(risk.drivingArticleTitle());
    }

    @Test
    @DisplayName("One severe article drives the supplier score instead of being averaged away")
    void worstArticleWins() {
        List<RiskResponse> articles = List.of(
                article("Port congestion", 12),
                article("Tariff on goods category", 85),
                article("Local factory maintenance", 18));

        RiskAggregator.SupplierRisk risk = aggregator.aggregate(articles);

        assertEquals(85, risk.riskScore());
        assertEquals(RiskLevel.HIGH, risk.riskLevel());
        assertEquals(38, risk.averageScore());
        assertEquals(3, risk.articleCount());
        assertEquals("Tariff on goods category", risk.drivingArticleTitle());
    }

    @Test
    @DisplayName("Only low-scoring articles stay LOW")
    void allLowArticles() {
        RiskAggregator.SupplierRisk risk = aggregator.aggregate(List.of(
                article("Same country mention", 5),
                article("Generic industry news", 39)));

        assertEquals(39, risk.riskScore());
        assertEquals(RiskLevel.LOW, risk.riskLevel());
    }

    @Test
    @DisplayName("Band boundaries are 40 for MEDIUM and 60 for HIGH")
    void bandBoundaries() {
        assertEquals(RiskLevel.LOW, aggregator.aggregate(List.of(article("a", 39))).riskLevel());
        assertEquals(RiskLevel.MEDIUM, aggregator.aggregate(List.of(article("a", 40))).riskLevel());
        assertEquals(RiskLevel.MEDIUM, aggregator.aggregate(List.of(article("a", 59))).riskLevel());
        assertEquals(RiskLevel.HIGH, aggregator.aggregate(List.of(article("a", 60))).riskLevel());
        assertEquals(RiskLevel.HIGH, aggregator.aggregate(List.of(article("a", 100))).riskLevel());
    }

    @Test
    @DisplayName("Out-of-range scores are clamped to 0..100")
    void clamping() {
        assertEquals(100, aggregator.aggregate(List.of(article("a", 140))).riskScore());
        assertEquals(0, aggregator.aggregate(List.of(article("a", -5))).riskScore());
        assertEquals(RiskLevel.LOW, aggregator.aggregate(List.of(article("a", -5))).riskLevel());
    }
}
