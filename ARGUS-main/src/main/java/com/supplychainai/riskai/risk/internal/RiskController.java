package com.supplychainai.riskai.risk.internal;

import java.util.List;
import java.util.Map;

import org.springframework.ai.document.Document;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.supplychainai.riskai.risk.RiskResponse;
import com.supplychainai.riskai.risk.RiskService;
import com.supplychainai.riskai.supplier.Supplier;
import com.supplychainai.riskai.supplier.SupplierRepository;
import com.supplychainai.riskai.supplier.SupplierVerificationStatus;

@RestController
@RequestMapping("/api")
public class RiskController {

    private final RiskService riskService;
    private final SupplierRepository supplierRepository;

    public RiskController(RiskService riskService, SupplierRepository supplierRepository) {
        this.riskService = riskService;
        this.supplierRepository = supplierRepository;
    }

    @GetMapping("/query")
    public RiskService.Response getQueries(
            @RequestParam(required = false) Long supplierId,
            Authentication authentication) {
        Long resolvedId = requireVerifiedSupplierId(supplierId, authentication);
        return riskService.getQ(resolvedId);
    }

    @GetMapping("/async")
    public List<Document> fetchNews(
            @RequestParam(required = false) Long supplierId,
            Authentication authentication) {
        Long resolvedId = requireVerifiedSupplierId(supplierId, authentication);
        return riskService.fetch(resolvedId);
    }

    @GetMapping("/risk")
    public ResponseEntity<List<RiskResponse>> getRiskAnalysis(
            @RequestParam(required = false) Long supplierId,
            Authentication authentication) {
        Long resolvedId = requireVerifiedSupplierId(supplierId, authentication);
        List<RiskResponse> results = riskService.getRiskScore(resolvedId);
        if (results.isEmpty()) {
            return ResponseEntity.ok()
                    .header("X-Argus-Message", "No recent news articles found within the configured age window; existing risk score unchanged.")
                    .body(results);
        }
        return ResponseEntity.ok(results);
    }

    @GetMapping("/automate")
    public List<RiskResponse> automate(
            @RequestParam(required = false) Long supplierId,
            Authentication authentication) {
        Long resolvedId = requireVerifiedSupplierId(supplierId, authentication);
        return riskService.getRiskScore(resolvedId);
    }

    private Long requireVerifiedSupplierId(Long supplierId, Authentication authentication) {
        Long resolvedId = resolveSupplierId(supplierId, authentication);
        if (resolvedId == null) {
            throw new UnverifiedSupplierException("Supplier identity is required");
        }
        Supplier supplier = supplierRepository.findById(resolvedId)
                .orElseThrow(() -> new UnverifiedSupplierException("Supplier not found"));
        if (supplier.getVerificationStatus() != SupplierVerificationStatus.VERIFIED) {
            throw new UnverifiedSupplierException(
                    "Supplier must be VERIFIED to access risk endpoints (current status: "
                            + supplier.getVerificationStatus() + ")");
        }
        return resolvedId;
    }

    @ExceptionHandler(UnverifiedSupplierException.class)
    public ResponseEntity<Map<String, String>> handleUnverifiedSupplier(UnverifiedSupplierException ex) {
        return ResponseEntity.status(HttpStatus.FORBIDDEN)
                .body(Map.of(
                        "error", "forbidden",
                        "message", ex.getMessage()));
    }

    private static final class UnverifiedSupplierException extends RuntimeException {
        UnverifiedSupplierException(String message) {
            super(message);
        }
    }

    private Long resolveSupplierId(Long supplierId, Authentication authentication) {
        if (authentication != null && authentication.isAuthenticated()) {
            boolean isAdmin = authentication.getAuthorities().stream()
                    .anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()));
            if (isAdmin && supplierId != null) {
                return supplierId;
            }
            try {
                return Long.valueOf(authentication.getName());
            } catch (NumberFormatException ignored) {
                return null;
            }
        }
        return supplierId;
    }
}
