package com.supplychainai.riskai.supplier.internal;

import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import com.supplychainai.riskai.supplier.AuthProvider;
import com.supplychainai.riskai.supplier.RiskLevel;
import com.supplychainai.riskai.supplier.Supplier;
import com.supplychainai.riskai.supplier.SupplierRepository;
import com.supplychainai.riskai.supplier.SupplierRole;
import com.supplychainai.riskai.supplier.SupplierVerificationStatus;

@RestController
@RequestMapping("/api/supplier")
public class SupplierController {

    private final SupplierRepository supplierRepository;

    public SupplierController(SupplierRepository supplierRepository) {
        this.supplierRepository = supplierRepository;
    }

    @GetMapping("/me")
    public SupplierProfileResponse getCurrentSupplier(Authentication authentication) {
        if (authentication == null || !authentication.isAuthenticated()) {
            throw new ResponseStatusException(
                    HttpStatus.UNAUTHORIZED,
                    "Authentication required"
            );
        }

        Long supplierId;
        try {
            supplierId = Long.valueOf(authentication.getName());
        } catch (NumberFormatException ex) {
            throw new ResponseStatusException(
                    HttpStatus.UNAUTHORIZED,
                    "Invalid supplier identity in token"
            );
        }

        Supplier supplier = supplierRepository.findById(supplierId)
                .orElseThrow(() -> new ResponseStatusException(
                        HttpStatus.NOT_FOUND,
                        "Supplier not found"
                ));

        return new SupplierProfileResponse(
                supplier.getId(),
                supplier.getName(),
                supplier.getEmail(),
                supplier.getRole(),
                supplier.getVerificationStatus(),
                supplier.getAuthProvider(),
                supplier.getCin(),
                supplier.getGstin(),
                supplier.getVerificationReason(),
                supplier.getRiskScore(),
                supplier.getRiskLevel()
        );
    }

    public record SupplierProfileResponse(
            Long supplierId,
            String name,
            String email,
            SupplierRole role,
            SupplierVerificationStatus verificationStatus,
            AuthProvider authProvider,
            String cin,
            String gstin,
            String verificationReason,
            Integer riskScore,
            RiskLevel riskLevel
    ) {}
}
