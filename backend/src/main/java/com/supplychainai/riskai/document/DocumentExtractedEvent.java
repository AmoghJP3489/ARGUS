package com.supplychainai.riskai.document;

/**
 * Domain event published when document OCR/PDFBox/Tika text and structured field extraction completes.
 */
public record DocumentExtractedEvent(
    String documentId,
    String supplierId,
    String supplierName,
    String fileName,
    String extractedText,
    ExtractedDocumentFields extractedFields,
    ExtractionStatus status
) {
    public DocumentExtractedEvent(
            String documentId,
            String supplierId,
            String supplierName,
            String fileName,
            String extractedText,
            ExtractionStatus status) {
        this(documentId, supplierId, supplierName, fileName, extractedText,
                DocumentFieldExtractor.extract(extractedText), status);
    }
}
