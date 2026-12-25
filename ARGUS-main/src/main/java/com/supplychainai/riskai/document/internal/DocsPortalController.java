package com.supplychainai.riskai.document.internal;

import java.io.FileNotFoundException;
import java.io.IOException;
import java.util.Map;

import org.bson.types.ObjectId;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import com.supplychainai.riskai.document.DocumentMetadata;
import com.supplychainai.riskai.supplier.SupplierRepository;
import com.supplychainai.riskai.supplier.SupplierVerificationStatus;

@RestController
public class DocsPortalController {

    private static final Logger log = LoggerFactory.getLogger(DocsPortalController.class);

    private final DocsUploadService docsUploadService;
    private final DocsStorageService docsStorageService;
    private final SupplierRepository supplierRepository;

    public DocsPortalController(
            DocsUploadService docsUploadService,
            DocsStorageService docsStorageService,
            SupplierRepository supplierRepository) {
        this.docsUploadService = docsUploadService;
        this.docsStorageService = docsStorageService;
        this.supplierRepository = supplierRepository;
    }

    @PostMapping("/api/supplier/docs/upload")
    public ResponseEntity<?> uploadDocs(@RequestParam("file") MultipartFile file, @AuthenticationPrincipal Jwt jwt) {
        if (jwt == null || !"SUPPLIER".equals(jwt.getClaimAsString("role"))) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).build();
        }

        String supplierId = jwt.getSubject();
        String supplierName = jwt.getClaimAsString("name");
        if (supplierName == null || supplierName.isBlank()) {
            supplierName = "Supplier-" + supplierId;
        }

        try {
            try {
                Long numericSupplierId = Long.valueOf(supplierId);
                supplierRepository.findById(numericSupplierId).ifPresent(supplier -> {
                    supplier.setVerificationStatus(SupplierVerificationStatus.PENDING);
                    supplier.setVerificationReason(null);
                    supplierRepository.save(supplier);
                });
            } catch (NumberFormatException ignored) {
                // Non-numeric subject; skip supplier status reset
            }

            DocumentMetadata metadata = docsUploadService.uploadDocs(file, supplierId, supplierName);
            return ResponseEntity.ok(Map.ofEntries(
                Map.entry("docId", metadata.idd().toHexString()),
                Map.entry("supId", metadata.supplierId()),
                Map.entry("supName", metadata.supplierName())
            ));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of(
                            "error", "bad_request",
                            "message", e.getMessage() != null ? e.getMessage() : "Invalid file"));
        } catch (IOException e) {
            log.error("Failed to store uploaded document for supplier {}", supplierId, e);
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                    .body(Map.of(
                            "error", "upload_failed",
                            "message", e.getMessage() != null ? e.getMessage() : "Failed to store document"));
        }
    }

    @GetMapping("/api/admin/docs/download/{docId}")
    public ResponseEntity<Resource> downloadDocs(@PathVariable("docId") String docId, @AuthenticationPrincipal Jwt jwt) {
        try {
            ObjectId objectId = new ObjectId(docId);
            DocumentMetadata metadata = docsUploadService.getDocumentMetadata(objectId);
            if (jwt == null || !jwt.getSubject().equals(metadata.supplierId())) {
                return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
            }

            Resource resource = docsStorageService.loadAsResource(metadata.uuid());
            return ResponseEntity.ok()
                    .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + metadata.ogName() + "\"")
                    .contentType(MediaType.parseMediaType(metadata.mimeType()))
                    .body(resource);
        } catch (FileNotFoundException e) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(null);
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(null);
        }
    }
}
