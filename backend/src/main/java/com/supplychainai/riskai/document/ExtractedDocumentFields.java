package com.supplychainai.riskai.document;

/**
 * Structured supplier and corporate fields extracted deterministically from document text
 * produced by PDFBox, Apache Tika, or RapidOCR.
 */
public record ExtractedDocumentFields(
        String cin,
        String gstin,
        String supplierName,
        String location,
        String goods
) {
    public static ExtractedDocumentFields empty() {
        return new ExtractedDocumentFields(null, null, null, null, null);
    }
}
