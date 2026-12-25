package com.supplychainai.riskai.causal;

import java.time.Instant;

public record CausalSimulationCompletedEvent(
        String supplierA,
        String supplierB,
        double transitDaysDelta,
        boolean isStatisticallySignificant,
        Instant timestamp
) {
    public CausalSimulationCompletedEvent(
            String supplierA,
            String supplierB,
            double transitDaysDelta,
            boolean isStatisticallySignificant) {
        this(supplierA, supplierB, transitDaysDelta, isStatisticallySignificant, Instant.now());
    }
}
