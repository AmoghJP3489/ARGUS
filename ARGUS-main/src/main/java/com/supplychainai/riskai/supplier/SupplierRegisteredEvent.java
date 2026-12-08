package com.supplychainai.riskai.supplier;

import java.time.Instant;

public record SupplierRegisteredEvent(
        Long supplierId,
        String email,
        String name,
        AuthProvider authProvider,
        Instant timestamp
) {
    public SupplierRegisteredEvent(Long supplierId, String email, String name, AuthProvider authProvider) {
        this(supplierId, email, name, authProvider, Instant.now());
    }
}
