package com.supplychainai.riskai.supplier;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Optional;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.supplychainai.riskai.supplier.internal.FuzzyNameMatcher;
import com.supplychainai.riskai.supplier.internal.McaCsvLookupService;
import com.supplychainai.riskai.supplier.internal.SupplierVerificationService;

class SupplierVerificationServiceTest {

    private static final String HEADER = "CORPORATE_IDENTIFICATION_NUMBER,COMPANY_NAME,COMPANY_STATUS,"
            + "COMPANY_CLASS,COMPANY_CATEGORY,COMPANY_SUB_CATEGORY,DATE_OF_REGISTRATION,REGISTERED_STATE,"
            + "AUTHORIZED_CAP,PAIDUP_CAPITAL,INDUSTRIAL_CLASS,PRINCIPAL_BUSINESS_ACTIVITY_AS_PER_CIN,"
            + "REGISTERED_OFFICE_ADDRESS,REGISTRAR_OF_COMPANIES,EMAIL_ADDR,LATEST_YEAR_ANNUAL_RETURN,"
            + "LATEST_YEAR_FINANCIAL_STATEMENT";

    private static final String ACTIVE_CIN = "U72200KA2000PTC027628";
    private static final String INACTIVE_CIN = "L17110MH1973PLC019786";
    private static final String UNKNOWN_CIN = "L99999XX9999XXX999999";

    @TempDir
    Path tempDir;

    private SupplierVerificationService verificationService;
    private SupplierRepository supplierRepository;
    private Supplier supplier;

    @BeforeEach
    void setUp() throws IOException {
        Path csv = tempDir.resolve("registered_companies.csv");
        Files.writeString(csv, String.join("\n",
                HEADER,
                ACTIVE_CIN + ",ACME INDUSTRIES PRIVATE LIMITED,ACTV,Private,Company,,,Karnataka,0.0,0.0,,"
                        + "Software,\"PLOT 5, INDUSTRIAL AREA, BENGALURU\",ROC BANGALORE,OPS@ACME.COM,,",
                INACTIVE_CIN + ",DEFUNCT TEXTILES LIMITED,STOF,Public,Company,,,Maharashtra,0.0,0.0,,"
                        + "Textiles,\"1 MILL ROAD, MUMBAI\",ROC MUMBAI,,,",
                ""), StandardCharsets.UTF_8);

        supplierRepository = mock(SupplierRepository.class);
        when(supplierRepository.save(any(Supplier.class))).thenAnswer(invocation -> invocation.getArgument(0));

        supplier = new Supplier();
        supplier.setId(7L);
        supplier.setName("Bhushan M B");
        supplier.setEmail("bhushan@example.com");
        supplier.setVerificationStatus(SupplierVerificationStatus.PENDING);
        when(supplierRepository.findById(7L)).thenReturn(Optional.of(supplier));

        verificationService = new SupplierVerificationService(
                supplierRepository,
                new McaCsvLookupService(csv.toString()),
                new FuzzyNameMatcher());
    }

    @Test
    @DisplayName("Active MCA registry row verifies the supplier via CIN fallback and overwrites the profile name")
    void activeRegistryRowVerifiesAndOverwritesName() {
        Supplier verified = verificationService.verifyFromExtractedText(7L,
                "Certificate of Incorporation\nCIN: " + ACTIVE_CIN + "\n").orElseThrow();

        assertEquals(SupplierVerificationStatus.VERIFIED, verified.getVerificationStatus());
        assertEquals("ACME INDUSTRIES PRIVATE LIMITED", verified.getName());
        assertEquals(ACTIVE_CIN, verified.getCin());
        assertEquals("PLOT 5, INDUSTRIAL AREA, BENGALURU", verified.getAddress());
        assertTrue(verified.getVerificationReason().startsWith("MCA registry match"));
    }

    @Test
    @DisplayName("Struck-off registry row rejects the supplier with the registry status as reason")
    void inactiveRegistryRowRejects() {
        Supplier rejected = verificationService.verifyFromExtractedText(7L,
                "Certificate of Incorporation\nCIN " + INACTIVE_CIN + "\n").orElseThrow();

        assertEquals(SupplierVerificationStatus.REJECTED, rejected.getVerificationStatus());
        assertEquals("Bhushan M B", rejected.getName());
        assertEquals(INACTIVE_CIN, rejected.getCin());
        assertTrue(rejected.getVerificationReason().contains("Struck off"));
        assertTrue(rejected.getVerificationReason().contains("STOF"));
    }

    @Test
    @DisplayName("CIN absent from the registry fails verification without touching the name")
    void unknownCinFails() {
        Supplier failed = verificationService.verifyFromExtractedText(7L,
                "CIN: " + UNKNOWN_CIN + "\n").orElseThrow();

        assertEquals(SupplierVerificationStatus.FAILED, failed.getVerificationStatus());
        assertEquals("Bhushan M B", failed.getName());
        assertTrue(failed.getVerificationReason().contains("not found in MCA registry"));
    }

    @Test
    @DisplayName("Document without any corporate identifier fails verification")
    void missingIdentifiersFails() {
        Supplier failed = verificationService.verifyFromExtractedText(7L, "Delivery challan, no ids here")
                .orElseThrow();

        assertEquals(SupplierVerificationStatus.FAILED, failed.getVerificationStatus());
        assertTrue(failed.getVerificationReason().contains("No GSTIN"));
    }
}
