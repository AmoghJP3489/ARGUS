package com.supplychainai.riskai.risk.internal;

import java.util.List;

import org.springframework.stereotype.Component;

import com.supplychainai.riskai.risk.RiskResponse;
import com.supplychainai.riskai.supplier.RiskLevel;

/**
 * Aggregates the per-article risk assessments into one supplier-level score.
 *
 * <p>The supplier score is the <b>highest</b> article score, because a plain average hides a real
 * threat: with ten articles at 10-19 and one at 85 the mean is ~16 (LOW) even though one article
 * describes a severe, direct disruption. The average is still reported alongside so the
 * distribution can be judged, and the article that drove the score is named for auditing.
 * The label is derived from the score with fixed bands, never taken from the model, so the same
 * assessments always produce the same supplier risk.
 */
@Component
public class RiskAggregator {

    public record SupplierRisk(
            int riskScore,
            RiskLevel riskLevel,
            int averageScore,
            int articleCount,
            String drivingArticleTitle) {
    }

    public SupplierRisk aggregate(List<RiskResponse> assessments) {
        if (assessments == null || assessments.isEmpty()) {
            return new SupplierRisk(0, RiskLevel.LOW, 0, 0, null);
        }

        int highest = -1;
        int sum = 0;
        String highestTitle = null;

        for (RiskResponse assessment : assessments) {
            if (assessment == null) {
                continue;
            }
            int score = clamp(assessment.riskScore());
            sum += score;
            if (score > highest) {
                highest = score;
                highestTitle = assessment.articleTitle();
            }
        }

        if (highest < 0) {
            return new SupplierRisk(0, RiskLevel.LOW, 0, 0, null);
        }

        int average = (int) Math.round((double) sum / assessments.size());
        return new SupplierRisk(highest, RiskLevel.fromScore(highest), average, assessments.size(), highestTitle);
    }

    private static int clamp(int score) {
        return Math.max(0, Math.min(100, score));
    }
}
