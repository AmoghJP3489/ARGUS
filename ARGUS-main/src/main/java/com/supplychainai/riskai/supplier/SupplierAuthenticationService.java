package com.supplychainai.riskai.supplier;

import java.util.Locale;

import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

@Service
public class SupplierAuthenticationService {

    private final SupplierRepository supplierRepository;
    private final ApplicationEventPublisher eventPublisher;

    public SupplierAuthenticationService(
            SupplierRepository supplierRepository,
            ApplicationEventPublisher eventPublisher) {
        this.supplierRepository = supplierRepository;
        this.eventPublisher = eventPublisher;
    }

    @Transactional
    public Supplier authenticateOrRegister(
            AuthProvider provider,
            String externalId,
            String email,
            String name) {
        if (provider == null || !StringUtils.hasText(externalId) || !StringUtils.hasText(email)) {
            throw authenticationError("Required provider identity information is missing");
        }

        String normalizedEmail = email.trim().toLowerCase(Locale.ROOT);
        var existing = supplierRepository.findByAuthProviderAndExternalId(provider, externalId);
        if (existing.isPresent()) {
            return existing.get();
        }

        if (provider == AuthProvider.GOOGLE) {
            var googleAccount = supplierRepository.findByGoogleId(externalId);
            if (googleAccount.isPresent()) {
                Supplier supplier = googleAccount.get();
                supplier.setAuthProvider(provider);
                supplier.setExternalId(externalId);
                return supplierRepository.save(supplier);
            }
        }

        if (supplierRepository.findByEmailIgnoreCase(normalizedEmail).isPresent()) {
            throw authenticationError(
                    "An account with this email already exists. Explicit account linking is required.");
        }

        Supplier supplier = new Supplier();
        supplier.setName(StringUtils.hasText(name) ? name.trim() : normalizedEmail);
        supplier.setEmail(normalizedEmail);
        supplier.setAuthProvider(provider);
        supplier.setExternalId(externalId);
        if (provider == AuthProvider.GOOGLE) {
            supplier.setGoogleId(externalId);
        }
        supplier.setRole(SupplierRole.SUPPLIER);
        supplier.setVerificationStatus(SupplierVerificationStatus.PENDING);

        Supplier saved = supplierRepository.save(supplier);
        eventPublisher.publishEvent(new SupplierRegisteredEvent(
                saved.getId(), saved.getEmail(), saved.getName(), saved.getAuthProvider()
        ));

        return saved;
    }

    private OAuth2AuthenticationException authenticationError(String message) {
        return new OAuth2AuthenticationException(
                new OAuth2Error("supplier_authentication_failed"),
                message);
    }
}
