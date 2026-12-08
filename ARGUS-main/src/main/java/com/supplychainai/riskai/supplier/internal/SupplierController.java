package com.supplychainai.riskai.supplier.internal;

import java.util.Map;

import com.supplychainai.riskai.supplier.Supplier;
import com.supplychainai.riskai.supplier.SupplierRepository;
import com.supplychainai.riskai.supplier.SupplierVerificationStatus;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/supplier")
public class SupplierController {

    private static final int MAX_FIELD_LENGTH = 200;

    private final SupplierRepository supplierRepository;

    public SupplierController(SupplierRepository supplierRepository) {
        this.supplierRepository = supplierRepository;
    }

    public record UpdateProfileRequest(String goods, String address) {
    }

    @GetMapping("/me")
    public Supplier getCurrentSupplier(Authentication authentication) {
        return findAuthenticatedSupplier(authentication);
    }

    @PutMapping("/me")
    public Supplier updateCurrentSupplier(
            @RequestBody(required = false) UpdateProfileRequest request,
            Authentication authentication) {
        Supplier supplier = findAuthenticatedSupplier(authentication);

        if (supplier.getVerificationStatus() != SupplierVerificationStatus.VERIFIED) {
            throw new ProfileForbiddenException(
                    "Supplier must be VERIFIED to update profile (current status: "
                            + supplier.getVerificationStatus() + ")");
        }

        if (request == null || request.goods() == null || request.goods().trim().isEmpty()) {
            throw new ProfileValidationException("Goods must not be blank");
        }

        String trimmedGoods = request.goods().trim();
        if (trimmedGoods.length() > MAX_FIELD_LENGTH) {
            throw new ProfileValidationException("Goods must be 200 characters or fewer");
        }

        String trimmedAddress = request.address() == null ? "" : request.address().trim();
        if (trimmedAddress.length() > MAX_FIELD_LENGTH) {
            throw new ProfileValidationException("Address must be 200 characters or fewer");
        }

        supplier.setGoods(trimmedGoods);
        supplier.setAddress(trimmedAddress.isEmpty() ? null : trimmedAddress);
        return supplierRepository.save(supplier);
    }

    private Supplier findAuthenticatedSupplier(Authentication authentication) {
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

        return supplierRepository.findById(supplierId)
                .orElseThrow(() -> new ResponseStatusException(
                        HttpStatus.NOT_FOUND,
                        "Supplier not found"
                ));
    }

    @ExceptionHandler(ProfileValidationException.class)
    public ResponseEntity<Map<String, String>> handleValidation(ProfileValidationException ex) {
        return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                .body(Map.of("error", "bad_request", "message", ex.getMessage()));
    }

    @ExceptionHandler(ProfileForbiddenException.class)
    public ResponseEntity<Map<String, String>> handleForbidden(ProfileForbiddenException ex) {
        return ResponseEntity.status(HttpStatus.FORBIDDEN)
                .body(Map.of("error", "forbidden", "message", ex.getMessage()));
    }

    private static final class ProfileValidationException extends RuntimeException {
        ProfileValidationException(String message) {
            super(message);
        }
    }

    private static final class ProfileForbiddenException extends RuntimeException {
        ProfileForbiddenException(String message) {
            super(message);
        }
    }
}
