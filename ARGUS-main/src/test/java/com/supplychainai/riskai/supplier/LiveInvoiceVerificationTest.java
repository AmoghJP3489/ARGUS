package com.supplychainai.riskai.supplier;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Optional;
import java.util.concurrent.Executor;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.client.RestTemplate;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.supplychainai.riskai.document.internal.DocumentExtractionService;
import com.supplychainai.riskai.supplier.internal.CorporateIdentifierExtractor;
import com.supplychainai.riskai.supplier.internal.FuzzyNameMatcher;
import com.supplychainai.riskai.supplier.internal.GstRegistryLookupService;
import com.supplychainai.riskai.supplier.internal.McaCsvLookupService;
import com.supplychainai.riskai.supplier.internal.SupplierVerificationService;

/**
 * Live end-to-end check of supplier verification against the real MCA dataset, starting from a
 * generated (fake) GST invoice PDF. The PDF is written to {@code samples/} so the same document can
 * be uploaded during a demo. Skipped when the local MCA dataset is not present.
 */
class LiveInvoiceVerificationTest {

    // A company that is present and ACTV in the local MCA extract.
    private static final String CIN = "L01131KA1943PLC000833";
    private static final String REGISTERED_NAME = "TATA COFFEE LIMITED";
    private static final String PAN = "AAACT2727Q";
    private static final String GSTIN = buildGstin("29", PAN, "1");

    private static final Path CSV = Paths.get(System.getProperty("app.mca.local-csv-path",
            "C:/Users/bhush/Downloads/verification dataset/registered_companies.csv"));
    private static final Path INVOICE = Paths.get("samples", "tata-coffee-gst-invoice.pdf");

    @Test
    @DisplayName("Fake GST invoice PDF is extracted and verified against the real MCA dataset")
    void invoicePdfVerifiesAgainstRealRegistry() throws IOException {
        Assumptions.assumeTrue(Files.isReadable(CSV), "MCA dataset not readable at " + CSV);

        long t0 = System.nanoTime();
        writeInvoicePdf(INVOICE);
        long tPdf = System.nanoTime();

        DocumentExtractionService extraction = new DocumentExtractionService(
                new RestTemplate(),
                (Executor) Runnable::run,
                new ObjectMapper());
        String text = extraction.extractText(INVOICE, INVOICE.getFileName().toString());
        long tExtract = System.nanoTime();

        CorporateIdentifierExtractor.CorporateIdentifiers ids = CorporateIdentifierExtractor.extract(text);
        long tIds = System.nanoTime();

        McaCsvLookupService lookup = new McaCsvLookupService(CSV.toString());
        McaCsvLookupService.McaCompanyRecord hit = lookup.findByCin(CIN).orElseThrow();
        long tLookup = System.nanoTime();

        SupplierRepository repository = mock(SupplierRepository.class);
        when(repository.save(any(Supplier.class))).thenAnswer(inv -> inv.getArgument(0));
        Supplier supplier = new Supplier();
        supplier.setId(42L);
        supplier.setName("Tata Coffee Pvt Ltd");
        supplier.setEmail("buyer@example.com");
        when(repository.findById(42L)).thenReturn(Optional.of(supplier));

        GstRegistryLookupService gstLookup = new GstRegistryLookupService(
                System.getProperty("app.gst.local-csv-path", "D:/Final-argus/test-data/gst_registry_TEST.csv"));
        SupplierVerificationService verification = new SupplierVerificationService(
                repository, lookup, gstLookup, new FuzzyNameMatcher());
        Supplier verified = verification.verifyFromExtractedText(42L, text).orElseThrow();
        long tVerify = System.nanoTime();

        System.out.printf("""

                ================= SUPPLIER VERIFICATION TIMINGS =================
                invoice pdf            : %s (%d bytes)
                generate pdf           : %6.0f ms
                detect + extract text  : %6.0f ms  (%d chars)
                CIN/GSTIN extraction   : %6.3f ms  (CIN=%s, GSTIN=%s)
                MCA registry lookup    : %6.0f ms  (registry says '%s', %s)
                verify + persist       : %6.0f ms  (incl. the lookup)
                ---------------------------------------------------------------
                status   : %s
                reason   : %s
                name     : '%s' -> '%s'
                address  : '%s'
                =================================================================

                """,
                INVOICE.toAbsolutePath(), Files.size(INVOICE),
                ms(tPdf - t0),
                ms(tExtract - tPdf), text.length(),
                ms(tIds - tExtract) / 1_000_000.0, ids.cin().orElse("-"), ids.gstin().orElse("-"),
                ms(tLookup - tIds), hit.companyName().trim(), hit.statusCode(),
                ms(tVerify - tLookup),
                verified.getVerificationStatus(),
                verified.getVerificationReason(),
                "Tata Coffee Pvt Ltd", verified.getName(),
                verified.getAddress() == null ? "" : verified.getAddress().trim());

        assertTrue(ids.cin().isPresent(), "CIN must be recovered from the extracted PDF text");
        assertEquals(CIN, ids.cin().orElseThrow());
        assertEquals(SupplierVerificationStatus.VERIFIED, verified.getVerificationStatus());
        assertTrue(REGISTERED_NAME.equalsIgnoreCase(verified.getName()));
    }

    /** Writes a plausible multi-line GST tax invoice for the registry company. */
    private void writeInvoicePdf(Path target) throws IOException {
        Files.createDirectories(target.getParent());
        String[] lines = {
            "TAX INVOICE",
            "GSTIN: " + GSTIN + "    State Code: 29 (Karnataka)",
            "Invoice No: TCL/2026-27/00417          Invoice Date: 04-11-2026",
            "",
            "Seller",
            "Tata Coffee Limited",
            "CIN: " + CIN,
            "PAN: " + PAN,
            "Pollibetta Estate, Kodagu, Karnataka 571215",
            "Email: secretarial@tata.com",
            "",
            "Buyer",
            "Argon Supply Chain Solutions Private Limited",
            "Bengaluru, Karnataka 560001",
            "GSTIN: 29AABCA1234B1ZV",
            "",
            "Description                     HSN     Qty      Rate        Amount",
            "Robusta coffee beans (cured)    0901    1,200 kg  320.00    384,000.00",
            "Arabica coffee beans (plant)    0901      450 kg  540.00    243,000.00",
            "",
            "Taxable Value                                          627,000.00",
            "CGST @ 2.5%                                             15,675.00",
            "SGST @ 2.5%                                             15,675.00",
            "Total Invoice Value                                    658,350.00",
            "",
            "Declaration: we certify that the CIN and GSTIN above belong to the seller.",
            "For Tata Coffee Limited                      Authorised Signatory"
        };

        try (PDDocument document = new PDDocument()) {
            PDPage page = new PDPage();
            document.addPage(page);
            try (PDPageContentStream content = new PDPageContentStream(document, page)) {
                content.setFont(PDType1Font.HELVETICA, 10);
                float y = 760;
                for (String line : lines) {
                    if (!line.isEmpty()) {
                        content.beginText();
                        content.newLineAtOffset(60, y);
                        content.showText(line);
                        content.endText();
                    }
                    y -= 18;
                }
            }
            document.save(target.toFile());
        }
    }

    /** GSTIN: 2 state digits + PAN + entity number + 'Z' + mod-36 checksum. */
    private static String buildGstin(String stateCode, String pan, String entityNumber) {
        String body = stateCode + pan + entityNumber;
        int sum = 0;
        for (int i = 0; i < body.length(); i++) {
            char c = body.charAt(i);
            int value = Character.isDigit(c) ? c - '0' : c - 'A' + 10;
            int product = value * (i % 2 == 0 ? 1 : 2);
            sum += product / 36 + product % 36;
        }
        int checksum = (36 - (sum % 36)) % 36;
        char check = (char) (checksum < 10 ? '0' + checksum : 'A' + checksum - 10);
        return body + "Z" + check;
    }

    private static double ms(long nanos) {
        return nanos / 1_000_000.0;
    }
}
