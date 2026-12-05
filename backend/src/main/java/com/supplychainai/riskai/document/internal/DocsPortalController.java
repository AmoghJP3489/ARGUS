package com.supplychainai.riskai.document.internal;

import java.io.FileNotFoundException;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;

import org.bson.types.ObjectId;
import org.springframework.core.io.Resource;
import org.springframework.data.domain.Page;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.InvalidMediaTypeException;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import com.supplychainai.riskai.document.DocumentMetadata;
import com.supplychainai.riskai.document.ExtractionStatus;

@RestController
public class DocsPortalController {

    private final DocsUploadService docsUploadService;
    private final DocsStorageService docsStorageService;

    public DocsPortalController(
            DocsUploadService docsUploadService,
            DocsStorageService docsStorageService) {
        this.docsUploadService = docsUploadService;
        this.docsStorageService = docsStorageService;
    }

    @PostMapping("/api/supplier/docs/upload")
    public ResponseEntity<?> uploadDocs(@RequestParam("file") MultipartFile file, @AuthenticationPrincipal Jwt jwt) {
        if (jwt == null || jwt.getSubject() == null || jwt.getSubject().isBlank()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of(
                    "error", "unauthorized",
                    "message", "Authentication required"
            ));
        }

        if (!hasRole(jwt, "SUPPLIER")) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of(
                    "error", "forbidden",
                    "message", "Only suppliers may upload verification documents"
            ));
        }

        String supplierId = jwt.getSubject();
        String supplierName = jwt.getClaimAsString("name");
        if (supplierName == null || supplierName.isBlank()) {
            supplierName = "Supplier-" + supplierId;
        }

        try {
            DocumentMetadata metadata = docsUploadService.uploadDocs(file, supplierId, supplierName);
            return ResponseEntity.ok(Map.ofEntries(
                Map.entry("docId", metadata.idd().toHexString()),
                Map.entry("supId", metadata.supplierId()),
                Map.entry("supName", metadata.supplierName()),
                Map.entry("extractionStatus", metadata.extractionStatus().name())
            ));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(Map.of(
                    "error", "invalid_upload",
                    "message", e.getMessage() != null ? e.getMessage() : "Invalid file upload"
            ));
        } catch (IOException e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(Map.of(
                    "error", "upload_failed",
                    "message", "Failed to store uploaded document"
            ));
        }
    }

    @GetMapping("/api/supplier/docs")
    public ResponseEntity<?> listSupplierDocs(
            @AuthenticationPrincipal Jwt jwt,
            @RequestParam(name = "page", defaultValue = "0") int page,
            @RequestParam(name = "size", defaultValue = "20") int size) {
        if (jwt == null || jwt.getSubject() == null || jwt.getSubject().isBlank()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of(
                    "error", "unauthorized",
                    "message", "Authentication required"
            ));
        }

        if (!hasRole(jwt, "SUPPLIER")) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of(
                    "error", "forbidden",
                    "message", "Only suppliers may view supplier documents"
            ));
        }

        Page<DocumentMetadata> results = docsUploadService.listSupplierDocuments(jwt.getSubject(), page, size);
        List<DocumentSummaryResponse> items = results.getContent().stream()
                .map(this::toSummaryResponse)
                .toList();

        return ResponseEntity.ok(new DocumentPageResponse(
                items,
                results.getNumber(),
                results.getSize(),
                results.getTotalElements(),
                results.getTotalPages()
        ));
    }

    @GetMapping("/api/supplier/docs/{docId}")
    public ResponseEntity<?> getSupplierDocStatus(
            @PathVariable("docId") String docId,
            @AuthenticationPrincipal Jwt jwt) {
        if (jwt == null || jwt.getSubject() == null || jwt.getSubject().isBlank()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of(
                    "error", "unauthorized",
                    "message", "Authentication required"
            ));
        }

        if (!hasRole(jwt, "SUPPLIER")) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of(
                    "error", "forbidden",
                    "message", "Only suppliers may inspect supplier documents"
            ));
        }

        if (!ObjectId.isValid(docId)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "error", "invalid_document_id",
                    "message", "Invalid document ID format"
            ));
        }

        try {
            DocumentMetadata metadata = docsUploadService.getDocumentMetadata(new ObjectId(docId));
            if (!Objects.equals(jwt.getSubject(), metadata.supplierId())) {
                return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of(
                        "error", "forbidden",
                        "message", "You do not have access to this document"
                ));
            }
            return ResponseEntity.ok(toSummaryResponse(metadata));
        } catch (FileNotFoundException ex) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of(
                    "error", "document_not_found",
                    "message", "Document not found"
            ));
        }
    }

    @DeleteMapping("/api/supplier/docs/{docId}")
    public ResponseEntity<Map<String, Object>> deleteSupplierDocument(
            @PathVariable("docId") String docId,
            @AuthenticationPrincipal Jwt jwt
    ) {
        if (jwt == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of(
                    "error", "unauthorized",
                    "message", "Authentication required"
            ));
        }

        if (!hasRole(jwt, "SUPPLIER")) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of(
                    "error", "forbidden",
                    "message", "Supplier authentication required"
            ));
        }

        if (!ObjectId.isValid(docId)) {
            return ResponseEntity.badRequest().body(Map.of(
                    "error", "invalid_document_id",
                    "message", "Invalid document ID"
            ));
        }

        try {
            docsUploadService.deleteSupplierDocument(new ObjectId(docId), jwt.getSubject());
            return ResponseEntity.ok(Map.of(
                    "docId", docId,
                    "status", "deleted"
            ));
        } catch (FileNotFoundException ex) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of(
                    "error", "document_not_found",
                    "message", "Document not found"
            ));
        } catch (SecurityException ex) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of(
                    "error", "forbidden",
                    "message", "You do not have access to this document"
            ));
        } catch (Exception ex) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(Map.of(
                    "error", "delete_failed",
                    "message", "Unable to remove document right now"
            ));
        }
    }

    @GetMapping("/api/admin/docs/download/{docId}")
    public ResponseEntity<Resource> downloadDocs(@PathVariable("docId") String docId, @AuthenticationPrincipal Jwt jwt) {
        if (jwt == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        }

        boolean isAdmin = hasRole(jwt, "ADMIN");
        boolean isSupplier = hasRole(jwt, "SUPPLIER");
        if (!isAdmin && !isSupplier) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }

        if (!ObjectId.isValid(docId)) {
            return ResponseEntity.badRequest().build();
        }

        try {
            ObjectId objectId = new ObjectId(docId);
            DocumentMetadata metadata = docsUploadService.getDocumentMetadata(objectId);
            if (!isAdmin && !Objects.equals(jwt.getSubject(), metadata.supplierId())) {
                return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
            }

            Resource resource = docsStorageService.loadAsResource(metadata.uuid());
            String safeFilename = sanitizeDownloadFilename(metadata.ogName());
            ContentDisposition contentDisposition = ContentDisposition.attachment()
                    .filename(safeFilename, StandardCharsets.UTF_8)
                    .build();

            return ResponseEntity.ok()
                    .header(HttpHeaders.CONTENT_DISPOSITION, contentDisposition.toString())
                    .contentType(resolveMediaType(metadata.mimeType()))
                    .body(resource);
        } catch (FileNotFoundException e) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(null);
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(null);
        }
    }

    private boolean hasRole(Jwt jwt, String expectedRole) {
        String role = jwt.getClaimAsString("role");
        String normalizedRole = role == null ? "" : role.trim().toUpperCase(Locale.ROOT);
        return expectedRole.equals(normalizedRole);
    }

    private DocumentSummaryResponse toSummaryResponse(DocumentMetadata metadata) {
        String hexId = metadata.idd().toHexString();
        return new DocumentSummaryResponse(
                hexId,
                sanitizeDownloadFilename(metadata.ogName()),
                metadata.mimeType(),
                metadata.size(),
                metadata.sentAt(),
                metadata.extractionStatus(),
                metadata.errorMessage(),
                "/api/admin/docs/download/" + hexId
        );
    }

    private String sanitizeDownloadFilename(String rawName) {
        if (rawName == null) {
            return "document";
        }
        String cleaned = rawName.replaceAll("[\\p{Cntrl}]", "");
        int lastSlash = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
        if (lastSlash >= 0) {
            cleaned = cleaned.substring(lastSlash + 1);
        }
        cleaned = cleaned.replace("\"", "").trim();
        if (cleaned.isEmpty() || ".".equals(cleaned) || "..".equals(cleaned)) {
            return "document";
        }
        if (cleaned.length() > 200) {
            cleaned = cleaned.substring(0, 200);
        }
        return cleaned;
    }

    private MediaType resolveMediaType(String mimeType) {
        if (mimeType == null || mimeType.isBlank()) {
            return MediaType.APPLICATION_OCTET_STREAM;
        }
        try {
            return MediaType.parseMediaType(mimeType);
        } catch (InvalidMediaTypeException ex) {
            return MediaType.APPLICATION_OCTET_STREAM;
        }
    }

    public record DocumentSummaryResponse(
            String docId,
            String fileName,
            String mimeType,
            long sizeBytes,
            Instant uploadedAt,
            ExtractionStatus extractionStatus,
            String errorMessage,
            String downloadUrl
    ) {}

    public record DocumentPageResponse(
            List<DocumentSummaryResponse> items,
            int page,
            int size,
            long totalElements,
            int totalPages
    ) {}
}
