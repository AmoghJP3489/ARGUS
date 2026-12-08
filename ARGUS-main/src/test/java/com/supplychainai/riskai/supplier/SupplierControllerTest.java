package com.supplychainai.riskai.supplier;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;

import com.supplychainai.riskai.supplier.internal.SupplierController;
import com.supplychainai.riskai.supplier.internal.SupplierController.UpdateProfileRequest;

class SupplierControllerTest {

    private SupplierRepository supplierRepository;
    private SupplierController controller;

    @BeforeEach
    void setUp() {
        supplierRepository = mock(SupplierRepository.class);
        controller = new SupplierController(supplierRepository);
    }

    private static Authentication authFor(long supplierId) {
        return new UsernamePasswordAuthenticationToken(
                Long.toString(supplierId),
                "n/a",
                List.of(new SimpleGrantedAuthority("ROLE_SUPPLIER")));
    }

    @Test
    @DisplayName("Valid PUT /api/supplier/me trims goods and address and returns updated supplier")
    void validUpdateTrimsAndSaves() {
        Supplier supplier = new Supplier();
        supplier.setId(10L);
        supplier.setName("Tata Coffee Limited");
        supplier.setEmail("supplier@example.com");
        supplier.setVerificationStatus(SupplierVerificationStatus.VERIFIED);

        when(supplierRepository.findById(10L)).thenReturn(Optional.of(supplier));
        when(supplierRepository.save(any(Supplier.class))).thenAnswer(inv -> inv.getArgument(0));

        Supplier updated = controller.updateCurrentSupplier(
                new UpdateProfileRequest("  coffee beans  ", "  Kodagu, Karnataka  "),
                authFor(10L));

        assertEquals("coffee beans", updated.getGoods());
        assertEquals("Kodagu, Karnataka", updated.getAddress());
        verify(supplierRepository).save(supplier);
    }

    @Test
    @DisplayName("Blank goods is rejected with validation error and does not save")
    void blankGoodsRejected() {
        Supplier supplier = new Supplier();
        supplier.setId(10L);
        supplier.setVerificationStatus(SupplierVerificationStatus.VERIFIED);

        when(supplierRepository.findById(10L)).thenReturn(Optional.of(supplier));

        RuntimeException ex = assertThrows(RuntimeException.class, () ->
                controller.updateCurrentSupplier(
                        new UpdateProfileRequest("   ", "Kodagu, Karnataka"),
                        authFor(10L)));

        assertEquals("Goods must not be blank", ex.getMessage());
        verify(supplierRepository, never()).save(any());
    }

    @Test
    @DisplayName("Another supplier's data is never touched when updating profile")
    void anotherSupplierNotTouched() {
        Supplier own = new Supplier();
        own.setId(10L);
        own.setName("Own Supplier");
        own.setVerificationStatus(SupplierVerificationStatus.VERIFIED);

        when(supplierRepository.findById(10L)).thenReturn(Optional.of(own));
        when(supplierRepository.save(any(Supplier.class))).thenAnswer(inv -> inv.getArgument(0));

        Supplier updated = controller.updateCurrentSupplier(
                new UpdateProfileRequest("spices", "Idukki, Kerala"),
                authFor(10L));

        assertEquals(10L, updated.getId());
        verify(supplierRepository).findById(10L);
        verify(supplierRepository, never()).findById(999L);
    }

    @Test
    @DisplayName("Unverified supplier is rejected with forbidden error")
    void unverifiedSupplierRejected() {
        Supplier pending = new Supplier();
        pending.setId(10L);
        pending.setVerificationStatus(SupplierVerificationStatus.PENDING);

        when(supplierRepository.findById(10L)).thenReturn(Optional.of(pending));

        RuntimeException ex = assertThrows(RuntimeException.class, () ->
                controller.updateCurrentSupplier(
                        new UpdateProfileRequest("coffee beans", "Kodagu, Karnataka"),
                        authFor(10L)));

        assertEquals("Supplier must be VERIFIED to update profile (current status: PENDING)", ex.getMessage());
        verify(supplierRepository, never()).save(any());
    }

    @Test
    @DisplayName("Goods or address exceeding 200 characters is rejected, while 200 characters is accepted")
    void enforces200CharLimit() {
        Supplier supplier = new Supplier();
        supplier.setId(10L);
        supplier.setVerificationStatus(SupplierVerificationStatus.VERIFIED);

        when(supplierRepository.findById(10L)).thenReturn(Optional.of(supplier));
        when(supplierRepository.save(any(Supplier.class))).thenAnswer(inv -> inv.getArgument(0));

        String s201 = "a".repeat(201);
        String s200 = "b".repeat(200);

        RuntimeException goodsEx = assertThrows(RuntimeException.class, () ->
                controller.updateCurrentSupplier(new UpdateProfileRequest(s201, "Kodagu"), authFor(10L)));
        assertEquals("Goods must be 200 characters or fewer", goodsEx.getMessage());

        RuntimeException addrEx = assertThrows(RuntimeException.class, () ->
                controller.updateCurrentSupplier(new UpdateProfileRequest("coffee", s201), authFor(10L)));
        assertEquals("Address must be 200 characters or fewer", addrEx.getMessage());
        verify(supplierRepository, never()).save(any());

        Supplier saved = controller.updateCurrentSupplier(new UpdateProfileRequest(s200, s200), authFor(10L));
        assertEquals(200, saved.getGoods().length());
        assertEquals(200, saved.getAddress().length());
        verify(supplierRepository).save(supplier);
    }
}
