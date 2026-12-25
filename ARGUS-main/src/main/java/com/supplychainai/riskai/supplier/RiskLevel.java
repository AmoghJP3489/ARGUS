package com.supplychainai.riskai.supplier;

/**
 * Supplier-level risk band, derived deterministically from the aggregated article score.
 * Bands match the scale the risk prompt gives the model: 0-39 LOW, 40-59 MEDIUM, 60-100 HIGH.
 */
public enum RiskLevel {
    LOW,
    MEDIUM,
    HIGH;

    public static RiskLevel fromScore(int score) {
        int clamped = Math.max(0, Math.min(100, score));
        if (clamped >= 60) {
            return HIGH;
        }
        if (clamped >= 40) {
            return MEDIUM;
        }
        return LOW;
    }
}
