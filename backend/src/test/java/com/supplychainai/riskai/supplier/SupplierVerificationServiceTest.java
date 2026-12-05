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
    @DisplayName("Active registry row verifies the supplier and overwrites the profile name")
    void activeRegistryRowVerifiesAndOverwritesName() {
        Supplier verified = verificationService.verifyFromExtractedText(7L,
                "Tax Invoice\nGSTIN: 29ABCDE1234F1Z5\nCIN: " + ACTIVE_CIN + "\n").orElseThrow();

        assertEquals(SupplierVerificationStatus.VERIFIED, verified.getVerificationStatus());
        assertEquals("ACME INDUSTRIES PRIVATE LIMITED", verified.getName());
        assertEquals(ACTIVE_CIN, verified.getCin());
        assertEquals("29ABCDE1234F1Z5", verified.getGstin());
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
        assertTrue(failed.getVerificationReason().contains("No CIN"));
    }

    @Test
    @DisplayName("GST registry CSV verifies ACTIVE GSTINs and rejects INACTIVE, CANCELLED, and SUSPENDED GSTINs")
    void gstRegistrySupportsActiveAndRejectsNonActive() throws IOException {
        Path gstCsv = tempDir.resolve("gst_registry.csv");
        Files.writeString(gstCsv, String.join("\n",
                "gstin,legal_name,trade_name,status,state,registration_date,taxpayer_type,source,dataset_version,last_updated",
                "27AABCA1234C1ZF,Apex Precision Components Private Limited,Apex Precision,ACTIVE,Maharashtra,2017-08-15,Regular,PROTOTYPE_CSV,v1.1,2026-11-24T18:00:00Z",
                "07AABEP2345R1ZX,Vedic Freight Logistics Private Limited,Vedic Freight,INACTIVE,Delhi,2020-03-15,Regular,PROTOTYPE_CSV,v1.1,2026-11-24T18:00:00Z",
                "24AABCB2345D1ZC,Bharat Agro-Chemical Intermediates Limited,Bharat Agrochem,CANCELLED,Gujarat,2017-09-20,Regular,PROTOTYPE_CSV,v1.1,2026-11-24T18:00:00Z",
                "27AABER4567T1ZD,Maratha Sheet Metal Works LLP,Maratha Sheet Metal,SUSPENDED,Maharashtra,2021-02-14,Regular,PROTOTYPE_CSV,v1.1,2026-11-24T18:00:00Z",
                ""), StandardCharsets.UTF_8);

        SupplierVerificationService gstVerifier = new SupplierVerificationService(
                supplierRepository,
                new McaCsvLookupService(gstCsv.toString()),
                new FuzzyNameMatcher());

        supplier.setVerificationStatus(SupplierVerificationStatus.PENDING);
        Supplier inactive = gstVerifier.verifyFromExtractedText(7L, "GSTIN 07AABEP2345R1ZX").orElseThrow();
        assertEquals(SupplierVerificationStatus.REJECTED, inactive.getVerificationStatus());
        assertTrue(inactive.getVerificationReason().contains("INACTIVE"));

        supplier.setVerificationStatus(SupplierVerificationStatus.PENDING);
        Supplier cancelled = gstVerifier.verifyFromExtractedText(7L, "GSTIN: 24AABCB2345D1ZC").orElseThrow();
        assertEquals(SupplierVerificationStatus.REJECTED, cancelled.getVerificationStatus());
        assertTrue(cancelled.getVerificationReason().contains("CANCELLED"));

        supplier.setVerificationStatus(SupplierVerificationStatus.PENDING);
        Supplier suspended = gstVerifier.verifyFromExtractedText(7L, "GSTIN: 27AABER4567T1ZD").orElseThrow();
        assertEquals(SupplierVerificationStatus.REJECTED, suspended.getVerificationStatus());
        assertTrue(suspended.getVerificationReason().contains("SUSPENDED"));

        supplier.setVerificationStatus(SupplierVerificationStatus.PENDING);
        Supplier unknown = gstVerifier.verifyFromExtractedText(7L, "GSTIN: 29ABCDE1234F1Z5").orElseThrow();
        assertEquals(SupplierVerificationStatus.FAILED, unknown.getVerificationStatus());
        assertTrue(unknown.getVerificationReason().contains("not found in GST registry"));

        supplier.setVerificationStatus(SupplierVerificationStatus.PENDING);
        Supplier active = gstVerifier.verifyFromExtractedText(7L, "Tax Invoice\nGSTIN: 27AABCA1234C1ZF\n").orElseThrow();
        assertEquals(SupplierVerificationStatus.VERIFIED, active.getVerificationStatus());
        assertEquals("Apex Precision Components Private Limited", active.getName());
        assertEquals("27AABCA1234C1ZF", active.getGstin());
        assertTrue(active.getVerificationReason().startsWith("GST registry match"));
    }

    @Test
    @DisplayName("Configured workspace GST CSV parses and verifies ACTIVE record 27AABCA1234C1ZF when present")
    void workspaceGstRegistryCsvLoadsCleanly() {
        Path workspaceCsv = Path.of("..", "..", "prototype_gst_registry_v2 new.csv");
        org.junit.jupiter.api.Assumptions.assumeTrue(Files.isReadable(workspaceCsv));

        SupplierVerificationService gstVerifier = new SupplierVerificationService(
                supplierRepository,
                new McaCsvLookupService(workspaceCsv.toString()),
                new FuzzyNameMatcher());

        Supplier verified = gstVerifier.verifyFromExtractedText(7L, "Tax Invoice\nGSTIN: 27AABCA1234C1ZF")
                .orElseThrow();
        assertEquals(SupplierVerificationStatus.VERIFIED, verified.getVerificationStatus());
        assertEquals("Apex Precision Components Private Limited", verified.getName());
    }

    @Test
    @DisplayName("Already VERIFIED supplier is re-evaluated on every new document upload")
    void verifiedSupplierIsReevaluatedOnSubsequentUpload() {
        Supplier firstVerified = verificationService.verifyFromExtractedText(7L,
                "Tax Invoice\nCIN: " + ACTIVE_CIN + "\nGSTIN: 29ABCDE1234F1Z5\n").orElseThrow();
        assertEquals(SupplierVerificationStatus.VERIFIED, firstVerified.getVerificationStatus());

        Supplier failedReupload = verificationService.verifyFromExtractedText(7L,
                "Random unrelated brochure with no identifiers").orElseThrow();
        assertEquals(SupplierVerificationStatus.FAILED, failedReupload.getVerificationStatus());
        assertTrue(failedReupload.getVerificationReason().contains("No CIN or GSTIN"));
        assertEquals(null, failedReupload.getCin());
        assertEquals(null, failedReupload.getGstin());

        Supplier rejectedReupload = verificationService.verifyFromExtractedText(7L,
                "Certificate CIN: " + INACTIVE_CIN).orElseThrow();
        assertEquals(SupplierVerificationStatus.REJECTED, rejectedReupload.getVerificationStatus());
        assertEquals(INACTIVE_CIN, rejectedReupload.getCin());
    }
}
