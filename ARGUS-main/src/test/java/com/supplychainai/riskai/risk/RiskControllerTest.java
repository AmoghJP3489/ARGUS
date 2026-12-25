package com.supplychainai.riskai.risk;

import static org.junit.jupiter.api.Assertions.assertEquals;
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

import com.supplychainai.riskai.risk.internal.RiskController;
import com.supplychainai.riskai.supplier.Supplier;
import com.supplychainai.riskai.supplier.SupplierRepository;
import com.supplychainai.riskai.supplier.SupplierVerificationStatus;

class RiskControllerTest {

    private RiskService riskService;
    private SupplierRepository supplierRepository;
    private RiskController controller;

    @BeforeEach
    void setUp() {
        riskService = mock(RiskService.class);
        supplierRepository = mock(SupplierRepository.class);
        controller = new RiskController(riskService, supplierRepository);
    }

    @Test
    @DisplayName("Normal supplier passing another supplierId receives only their own data")
    void normalSupplierIgnoresPassedSupplierId() {
        Supplier ownSupplier = new Supplier();
        ownSupplier.setId(10L);
        ownSupplier.setVerificationStatus(SupplierVerificationStatus.VERIFIED);

        when(supplierRepository.findById(10L)).thenReturn(Optional.of(ownSupplier));
        List<RiskResponse> expected = List.of(new RiskResponse("Own Signal", 25, "LOW", "Normal"));
        when(riskService.getRiskScore(10L)).thenReturn(expected);

        Authentication auth = new UsernamePasswordAuthenticationToken(
                "10",
                "n/a",
                List.of(new SimpleGrantedAuthority("ROLE_SUPPLIER")));

        List<RiskResponse> result = controller.getRiskAnalysis(999L, auth).getBody();

        assertEquals(expected, result);
        verify(riskService).getRiskScore(10L);
        verify(riskService, never()).getRiskScore(999L);
    }

    @Test
    @DisplayName("Admin may pass another supplierId and receive that supplier's data")
    void adminMayPassSupplierId() {
        Supplier targetSupplier = new Supplier();
        targetSupplier.setId(42L);
        targetSupplier.setVerificationStatus(SupplierVerificationStatus.VERIFIED);

        when(supplierRepository.findById(42L)).thenReturn(Optional.of(targetSupplier));
        List<RiskResponse> expected = List.of(new RiskResponse("Target Signal", 70, "HIGH", "Port delay"));
        when(riskService.getRiskScore(42L)).thenReturn(expected);

        Authentication auth = new UsernamePasswordAuthenticationToken(
                "1",
                "n/a",
                List.of(new SimpleGrantedAuthority("ROLE_ADMIN")));

        List<RiskResponse> result = controller.getRiskAnalysis(42L, auth).getBody();

        assertEquals(expected, result);
        verify(riskService).getRiskScore(42L);
    }
}
