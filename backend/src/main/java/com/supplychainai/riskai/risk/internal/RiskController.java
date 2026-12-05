package com.supplychainai.riskai.risk.internal;

import java.util.List;

import org.springframework.ai.document.Document;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.supplychainai.riskai.risk.RiskResponse;
import com.supplychainai.riskai.risk.RiskService;

@RestController
@RequestMapping("/api/risk")
public class RiskController {

    private final RiskService riskService;

    public RiskController(RiskService riskService) {
        this.riskService = riskService;
    }

    @GetMapping("/query")
    public RiskService.Response getQueries(
            @RequestParam(name = "supplierId", required = false) Long supplierId,
            Authentication authentication) {
        return riskService.getQ(resolveSupplierId(supplierId, authentication));
    }

    @GetMapping("/async")
    public List<Document> fetchNews(
            @RequestParam(name = "supplierId", required = false) Long supplierId,
            Authentication authentication) {
        return riskService.fetch(resolveSupplierId(supplierId, authentication));
    }

    @GetMapping
    public List<RiskResponse> getRiskAnalysis(
            @RequestParam(name = "supplierId", required = false) Long supplierId,
            Authentication authentication) {
        return riskService.getRiskScore(resolveSupplierId(supplierId, authentication));
    }

    @GetMapping("/automate")
    public List<RiskResponse> automate(
            @RequestParam(name = "supplierId", required = false) Long supplierId,
            Authentication authentication) {
        return riskService.getRiskScore(resolveSupplierId(supplierId, authentication));
    }

    private Long resolveSupplierId(Long requestedSupplierId, Authentication authentication) {
        boolean isAdmin = authentication != null && authentication.getAuthorities().stream()
                .anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()));
        if (isAdmin && requestedSupplierId != null) {
            return requestedSupplierId;
        }
        if (authentication != null && authentication.isAuthenticated()) {
            try {
                return Long.valueOf(authentication.getName());
            } catch (NumberFormatException ignored) {
                return null;
            }
        }
        return null;
    }
}
