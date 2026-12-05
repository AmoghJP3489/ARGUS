package com.supplychainai.riskai.risk;

public record RiskResponse(String articleTitle, int riskScore, String riskLevel, String reason) {
}
