package com.supplychainai.riskai.supplier;

import java.time.Instant;

public record SupplierVerifiedEvent(
        Long supplierId,
        String email,
        SupplierVerificationStatus status,
        String details,
        Instant timestamp
) {
    public SupplierVerifiedEvent(Long supplierId, String email, SupplierVerificationStatus status, String details) {
        this(supplierId, email, status, details, Instant.now());
    }
}
