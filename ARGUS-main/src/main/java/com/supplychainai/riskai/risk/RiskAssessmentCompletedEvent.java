package com.supplychainai.riskai.risk;

import java.time.Instant;

public record RiskAssessmentCompletedEvent(
        int assessmentCount,
        Instant timestamp
) {
    public RiskAssessmentCompletedEvent(int assessmentCount) {
        this(assessmentCount, Instant.now());
    }
}
