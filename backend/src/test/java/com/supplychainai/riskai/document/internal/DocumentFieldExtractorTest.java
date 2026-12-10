package com.supplychainai.riskai.document;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.io.IOException;
import java.lang.reflect.Proxy;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;

import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.bson.types.ObjectId;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.RestTemplate;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.supplychainai.riskai.document.internal.DocsStorageService;
import com.supplychainai.riskai.document.internal.DocsUploadService;
import com.supplychainai.riskai.document.internal.DocumentExtractionListener;
import com.supplychainai.riskai.document.internal.DocumentExtractionService;
import com.supplychainai.riskai.document.internal.DocumentExtractionService.ExtractionResult;
import com.supplychainai.riskai.document.internal.DocumentRepository;
import com.supplychainai.riskai.document.internal.DocumentStorageProperties;

class DocumentFieldExtractorTest {

    @TempDir
    Path tempDir;

    @Test
    @DisplayName("Extracts seller name, location, goods, CIN, and GSTIN from multi-line invoice without picking up buyer")
    void extractsSellerProfileAndIgnoresBuyer() {
        String invoiceText = """
                TAX INVOICE
                GSTIN: 29AAACT2727Q1Z5    State Code: 29 (Karnataka)
                Invoice No: TCL/2026-27/00417

                Seller
                Tata Coffee Limited
                CIN: L01131KA1943PLC000833
                PAN: AAACT2727Q
                Pollibetta Estate, Kodagu, Karnataka 571215
                Email: secretarial@tata.com

                Buyer
                Argon Supply Chain Solutions Private Limited
                Bengaluru, Karnataka 560001
                GSTIN: 29AABCA1234B1ZV

                Description                     HSN     Qty      Rate        Amount
                Robusta coffee beans (cured)    0901    1,200 kg  320.00    384,000.00
                Arabica coffee beans (plant)    0901      450 kg  540.00    243,000.00

                Taxable Value                                          627,000.00
                """;

        ExtractedDocumentFields fields = DocumentFieldExtractor.extract(invoiceText);

        assertEquals("L01131KA1943PLC000833", fields.cin());
        assertEquals("29AAACT2727Q1Z5", fields.gstin());
        assertEquals("Tata Coffee Limited", fields.supplierName());
        assertEquals("Pollibetta Estate, Kodagu, Karnataka 571215", fields.location());
        assertEquals("Robusta coffee beans (cured), Arabica coffee beans (plant)", fields.goods());
    }

    @Test
    @DisplayName("Extracts labeled supplier fields from certificate or unstructured text")
    void extractsLabeledFields() {
        String text = """
                Legal Name: Bharat Precision Forgings Pvt Ltd
                Principal Place of Business: Plot 14, Chakan MIDC, Pune, Maharashtra 410501
                Nature of Business Activity: automotive crankshafts, transmission gears
                CIN: U28910MH2015PTC261111
                """;

        ExtractedDocumentFields fields = DocumentFieldExtractor.extract(text);

        assertEquals("U28910MH2015PTC261111", fields.cin());
        assertNull(fields.gstin());
        assertEquals("Bharat Precision Forgings Pvt Ltd", fields.supplierName());
        assertEquals("Plot 14, Chakan MIDC, Pune, Maharashtra 410501", fields.location());
        assertEquals("automotive crankshafts, transmission gears", fields.goods());
    }

    @Test
    @DisplayName("DocumentExtractionService extracts structured fields alongside PDF text and persists them via listener")
    void extractionServiceAndListenerPersistFieldsToMongo() throws IOException {
        Path pdfPath = tempDir.resolve("supplier-invoice.pdf");
        String[] lines = {
            "TAX INVOICE",
            "GSTIN: 29ABCDE1234F1Z5",
            "Seller",
            "Acme Precision Castings Ltd",
            "CIN: U72200KA2000PTC027628",
            "Plot 5, Peenya Industrial Area, Bengaluru 560058",
            "Buyer",
            "Test Buyer Corp",
            "Description   HSN   Qty   Rate   Amount",
            "CNC aluminium housings   7616   500 pcs   420.00   210000.00",
            "Taxable Value 210000.00"
        };

        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage();
            doc.addPage(page);
            try (PDPageContentStream content = new PDPageContentStream(doc, page)) {
                content.setFont(PDType1Font.HELVETICA, 10);
                float y = 760;
                for (String line : lines) {
                    content.beginText();
                    content.newLineAtOffset(50, y);
                    content.showText(line);
                    content.endText();
                    y -= 18;
                }
            }
            doc.save(pdfPath.toFile());
        }

        DocumentExtractionService extractionService = new DocumentExtractionService(
                new RestTemplate(), (Executor) Runnable::run, new ObjectMapper());
        ExtractionResult result = extractionService.extractDocument(pdfPath, "supplier-invoice.pdf");

        assertNotNull(result.fields());
        assertEquals("U72200KA2000PTC027628", result.fields().cin());
        assertEquals("29ABCDE1234F1Z5", result.fields().gstin());
        assertEquals("Acme Precision Castings Ltd", result.fields().supplierName());
        assertEquals("Plot 5, Peenya Industrial Area, Bengaluru 560058", result.fields().location());
        assertEquals("CNC aluminium housings", result.fields().goods());

        ObjectId docId = new ObjectId();
        DocumentMetadata initial = new DocumentMetadata(
                docId, "supplier-invoice.pdf", "supplier-invoice.pdf",
                "application/pdf", "7", "Acme", 1234L, Instant.now());

        Map<ObjectId, DocumentMetadata> store = new ConcurrentHashMap<>();
        store.put(docId, initial);
        DocumentRepository repository = (DocumentRepository) Proxy.newProxyInstance(
                DocumentRepository.class.getClassLoader(),
                new Class<?>[] { DocumentRepository.class },
                (proxy, method, args) -> switch (method.getName()) {
                    case "findById" -> Optional.ofNullable(store.get(args[0]));
                    case "save" -> {
                        DocumentMetadata meta = (DocumentMetadata) args[0];
                        store.put(meta.idd(), meta);
                        yield meta;
                    }
                    default -> throw new UnsupportedOperationException(method.getName());
                });

        List<Object> publishedEvents = new ArrayList<>();
        ApplicationEventPublisher publisher = publishedEvents::add;
        DocumentStorageProperties props = new DocumentStorageProperties(tempDir.toString(), java.util.Set.of("application/pdf"));
        DocsUploadService uploadService = new DocsUploadService(
                new DocsStorageService(props),
                repository,
                props,
                publisher);
        DocumentExtractionListener listener = new DocumentExtractionListener(
                extractionService, uploadService, publisher);

        listener.onDocumentUploaded(new DocumentUploadedEvent(
                docId.toHexString(), "7", "Acme", "supplier-invoice.pdf", pdfPath));

        DocumentMetadata finalSaved = store.get(docId);
        assertEquals(ExtractionStatus.COMPLETED, finalSaved.extractionStatus());
        assertEquals("Plot 5, Peenya Industrial Area, Bengaluru 560058", finalSaved.extractedFields().location());
        assertEquals("CNC aluminium housings", finalSaved.extractedFields().goods());

        assertEquals(1, publishedEvents.size());
        DocumentExtractedEvent event = (DocumentExtractedEvent) publishedEvents.get(0);
        assertEquals("CNC aluminium housings", event.extractedFields().goods());
    }

    @Test
    @DisplayName("DocumentExtractionService extracts structured fields from RapidOCR sidecar response on scanned PDF")
    void extractsFieldsFromRapidOcrSidecarResponse() throws IOException {
        Path blankPdf = tempDir.resolve("scanned.pdf");
        try (PDDocument doc = new PDDocument()) {
            doc.addPage(new PDPage());
            doc.save(blankPdf.toFile());
        }

        RestTemplate stubRestTemplate = new RestTemplate() {
            @Override
            @SuppressWarnings("unchecked")
            public <T> ResponseEntity<T> postForEntity(
                    String url, Object request, Class<T> responseType, Object... uriVariables) {
                String json = """
                        {
                          "code": 0,
                          "data": [
                            {"text": "Seller", "score": 0.99},
                            {"text": "Sunrise Polymers Pvt Ltd", "score": 0.98},
                            {"text": "CIN: U25200GJ2018PTC102345", "score": 0.97},
                            {"text": "Plot 44, GIDC Ankleshwar, Gujarat 393002", "score": 0.96},
                            {"text": "Description HSN Qty Rate Amount", "score": 0.97},
                            {"text": "HDPE Granules 3901 2000 kg 110.00 220000.00", "score": 0.96}
                          ]
                        }
                        """;
                return new ResponseEntity<>((T) json, HttpStatus.OK);
            }
        };

        DocumentExtractionService extractionService = new DocumentExtractionService(
                stubRestTemplate, (Executor) Runnable::run, new ObjectMapper());
        ExtractionResult result = extractionService.extractDocument(blankPdf, "scanned.pdf");

        assertEquals("U25200GJ2018PTC102345", result.fields().cin());
        assertEquals("Sunrise Polymers Pvt Ltd", result.fields().supplierName());
        assertEquals("Plot 44, GIDC Ankleshwar, Gujarat 393002", result.fields().location());
        assertEquals("HDPE Granules", result.fields().goods());
    }
}
