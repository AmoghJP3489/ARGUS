package com.supplychainai.riskai.supplier;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Optional;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import com.supplychainai.riskai.shared.RedisService;
import com.supplychainai.riskai.supplier.internal.FuzzyNameMatcher;
import com.supplychainai.riskai.supplier.internal.GstRegistryLookupService;
import com.supplychainai.riskai.supplier.internal.McaCsvLookupService;
import com.supplychainai.riskai.supplier.internal.SupplierVerificationService;

class GstSupplierVerificationTest {

    private static final Path TEST_GST_CSV = Paths.get("D:/Final-argus/test-data/gst_registry_TEST.csv");
    private static final Path SAMPLE_INVOICE = Paths.get("samples/tata-coffee-gst-invoice.pdf");

    private SupplierVerificationService verificationService;
    private SupplierRepository supplierRepository;
    private RedisService redisService;
    private Supplier supplier;

    @BeforeEach
    void setUp() {
        GstRegistryLookupService gstLookup = new GstRegistryLookupService(TEST_GST_CSV.toString());
        McaCsvLookupService mcaLookup = new McaCsvLookupService("");
        supplierRepository = mock(SupplierRepository.class);
        redisService = mock(RedisService.class);

        supplier = new Supplier();
        supplier.setId(42L);
        supplier.setName("Initial Supplier");
        supplier.setEmail("supplier@example.com");
        supplier.setVerificationStatus(SupplierVerificationStatus.PENDING);

        when(supplierRepository.findById(42L)).thenReturn(Optional.of(supplier));
        when(supplierRepository.save(any(Supplier.class))).thenAnswer(inv -> inv.getArgument(0));

        verificationService = new SupplierVerificationService(
                supplierRepository,
                mcaLookup,
                gstLookup,
                new FuzzyNameMatcher(),
                redisService);
    }

    @Test
    @DisplayName("Sample invoice PDF with ACTIVE GSTIN verifies supplier and sets legal_name")
    void sampleInvoiceActiveGstinVerifies() throws IOException {
        String invoiceText;
        try (InputStream is = Files.newInputStream(SAMPLE_INVOICE);
             PDDocument doc = PDDocument.load(is)) {
            invoiceText = new PDFTextStripper().getText(doc);
        }

        Optional<Supplier> result = verificationService.verifyFromExtractedText(42L, invoiceText);
        assertTrue(result.isPresent());
        Supplier verified = result.get();
        assertEquals(SupplierVerificationStatus.VERIFIED, verified.getVerificationStatus());
        assertEquals("29AAACT2727Q1ZR", verified.getGstin());
        assertEquals("Tata Coffee Limited", verified.getName());
        assertEquals("GST registry match: Tata Coffee Limited (29AAACT2727Q1ZR)", verified.getVerificationReason());
    }

    @Test
    @DisplayName("CANCELLED GSTIN 24AABCB2345D1ZC is REJECTED with registry status")
    void cancelledGstinIsRejected() {
        Optional<Supplier> result = verificationService.verifyFromExtractedText(
                42L,
                "Tax Invoice\nSeller GSTIN: 24AABCB2345D1ZC\nBuyer GSTIN: 27AABCA1234C1ZF");

        assertTrue(result.isPresent());
        assertEquals(SupplierVerificationStatus.REJECTED, result.get().getVerificationStatus());
        assertEquals("GST registry status: CANCELLED", result.get().getVerificationReason());
    }

    @Test
    @DisplayName("Unknown GSTIN fails verification")
    void unknownGstinFails() {
        Optional<Supplier> result = verificationService.verifyFromExtractedText(
                42L,
                "Supplier GSTIN: 29ZZZZZ9999Z1Z5");

        assertTrue(result.isPresent());
        assertEquals(SupplierVerificationStatus.FAILED, result.get().getVerificationStatus());
        assertEquals("GSTIN 29ZZZZZ9999Z1Z5 not found in GST registry", result.get().getVerificationReason());
    }

    @Test
    @DisplayName("Document with no GSTIN fails verification")
    void noGstinFails() {
        Optional<Supplier> result = verificationService.verifyFromExtractedText(
                42L,
                "Invoice #1001\nAmount: INR 45,000\nPayment due in 30 days.");

        assertTrue(result.isPresent());
        assertEquals(SupplierVerificationStatus.FAILED, result.get().getVerificationStatus());
        assertEquals("No GSTIN found in document", result.get().getVerificationReason());
    }

    @Test
    @DisplayName("OCR-glued GSTIN followed by letters verifies without trailing space")
    void gluedOcrTextVerifies() {
        Optional<Supplier> result = verificationService.verifyFromExtractedText(
                42L,
                "TAX INVOICE\nGSTIN: 29AAACT2727Q1ZRState Code: 29 (Karnataka)\nBuyer\nGSTIN: 29AABCA1234B1ZV");

        assertTrue(result.isPresent());
        assertEquals(SupplierVerificationStatus.VERIFIED, result.get().getVerificationStatus());
        assertEquals("29AAACT2727Q1ZR", result.get().getGstin());
        assertEquals("Tata Coffee Limited", result.get().getName());
    }

    @Test
    @DisplayName("Document with GSTIN only in Buyer section fails and does not store buyer GSTIN")
    void buyerOnlyGstinFailsAndDoesNotStoreGstin() {
        Optional<Supplier> result = verificationService.verifyFromExtractedText(
                42L,
                "TAX INVOICE\nBuyer\nApex Precision Components\nGSTIN: 27AABCA1234C1ZF");

        assertTrue(result.isPresent());
        assertEquals(SupplierVerificationStatus.FAILED, result.get().getVerificationStatus());
        assertEquals("Could not identify the seller's GSTIN", result.get().getVerificationReason());
        assertNull(result.get().getGstin());
    }

    @Test
    @DisplayName("ACTIVE buyer GSTIN with unregistered seller GSTIN must end FAILED, not VERIFIED")
    void activeBuyerWithUnregisteredSellerFails() {
        Optional<Supplier> result = verificationService.verifyFromExtractedText(
                42L,
                "Seller GSTIN: 29ZZZZZ9999Z1Z5\nBuyer\nApex Precision Components\nGSTIN: 27AABCA1234C1ZF");

        assertTrue(result.isPresent());
        assertEquals(SupplierVerificationStatus.FAILED, result.get().getVerificationStatus());
        assertEquals("GSTIN 29ZZZZZ9999Z1Z5 not found in GST registry", result.get().getVerificationReason());
        assertEquals("29ZZZZZ9999Z1Z5", result.get().getGstin());
    }

    @Test
    @DisplayName("Changing GSTIN on re-verification clears prior goods, address, risk score/level, and Redis query cache")
    void gstinChangeClearsPriorCompanyDataAndRedisCache() {
        supplier.setName("Apex Precision Components Private Limited");
        supplier.setGstin("27AABCA1234C1ZF");
        supplier.setGoods("cement");
        supplier.setAddress("Mumbai, Maharashtra");
        supplier.setRiskScore(55);
        supplier.setRiskLevel(RiskLevel.MEDIUM);
        supplier.setVerificationStatus(SupplierVerificationStatus.VERIFIED);

        Optional<Supplier> result = verificationService.verifyFromExtractedText(
                42L,
                "TAX INVOICE\nSeller\nTata Coffee Limited\nGSTIN: 29AAACT2727Q1ZR");

        assertTrue(result.isPresent());
        Supplier updated = result.get();
        assertEquals(SupplierVerificationStatus.VERIFIED, updated.getVerificationStatus());
        assertEquals("29AAACT2727Q1ZR", updated.getGstin());
        assertEquals("Tata Coffee Limited", updated.getName());
        assertNull(updated.getGoods());
        assertNull(updated.getAddress());
        assertNull(updated.getRiskScore());
        assertNull(updated.getRiskLevel());
        verify(redisService).delete("qwenResponse:42");
        verify(redisService).deleteByPattern("qwenResponse:42:*");
    }

    @Test
    @DisplayName("Unchanged GSTIN on re-verification keeps goods, address, risk score/level, and Redis query cache")
    void unchangedGstinKeepsExistingProfileAndCache() {
        supplier.setName("Tata Coffee Limited");
        supplier.setGstin("29AAACT2727Q1ZR");
        supplier.setGoods("coffee beans");
        supplier.setAddress("Kodagu, Karnataka");
        supplier.setRiskScore(25);
        supplier.setRiskLevel(RiskLevel.LOW);
        supplier.setVerificationStatus(SupplierVerificationStatus.VERIFIED);

        Optional<Supplier> result = verificationService.verifyFromExtractedText(
                42L,
                "TAX INVOICE\nSeller\nTata Coffee Limited\nGSTIN: 29AAACT2727Q1ZR");

        assertTrue(result.isPresent());
        Supplier updated = result.get();
        assertEquals(SupplierVerificationStatus.VERIFIED, updated.getVerificationStatus());
        assertEquals("29AAACT2727Q1ZR", updated.getGstin());
        assertEquals("coffee beans", updated.getGoods());
        assertEquals("Kodagu, Karnataka", updated.getAddress());
        assertEquals(25, updated.getRiskScore());
        assertEquals(RiskLevel.LOW, updated.getRiskLevel());
        verify(redisService, never()).delete(any());
        verify(redisService, never()).deleteByPattern(any());
    }
}
