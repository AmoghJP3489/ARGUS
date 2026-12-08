package com.supplychainai.riskai.risk.internal;

import java.util.List;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import com.supplychainai.riskai.risk.RiskResponse;
import com.supplychainai.riskai.risk.RiskService;

@EnableScheduling
@Configuration
@Component
@ConditionalOnProperty(name = "app.risk.scheduler.enabled", havingValue = "true", matchIfMissing = true)
public class RiskScheduler {

    private static final Logger log = LoggerFactory.getLogger(RiskScheduler.class);
    private final RiskService riskService;

    public RiskScheduler(RiskService riskService) {
        this.riskService = riskService;
    }

    @Scheduled(fixedRate = 60000)
    public void scheduleRiskTask() {
        try {
            List<RiskResponse> riskScore = riskService.getRiskScore();
            log.info("Scheduled Risk Score completed: {} responses", riskScore != null ? riskScore.size() : 0);
        } catch (Exception ex) {
            log.warn("Scheduled risk assessment failed: {}", ex.getMessage());
        }
    }
}
