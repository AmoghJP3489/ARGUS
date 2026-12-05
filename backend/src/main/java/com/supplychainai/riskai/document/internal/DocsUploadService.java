package com.supplychainai.riskai.document.internal;

import java.io.ByteArrayInputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Collections;
import java.util.Locale;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;

import org.apache.tika.Tika;
import org.apache.tika.io.TikaInputStream;
import org.bson.types.ObjectId;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.core.io.Resource;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.util.unit.DataSize;
import org.springframework.web.multipart.MultipartFile;

import com.supplychainai.riskai.document.DocumentMetadata;
import com.supplychainai.riskai.document.DocumentUploadedEvent;
import com.supplychainai.riskai.document.DocumentVerificationLookup;
import com.supplychainai.riskai.document.ExtractionStatus;

@Service
public class DocsUploadService implements DocumentVerificationLookup {

    private static final Logger log = LoggerFactory.getLogger(DocsUploadService.class);
    private static final DataSize DEFAULT_MAX_FILE_SIZE = DataSize.ofMegabytes(8);

    private final DocsStorageService docsStorageService;
    private final DocumentRepository documentRepository;
    private final Set<String> allowedMimeTypes;
    private final ApplicationEventPublisher eventPublisher;
    private final long maxFileSizeBytes;
    private final Tika tika;

    public DocsUploadService(
            DocsStorageService docsStorageService,
            DocumentRepository documentRepository,
            DocumentStorageProperties properties,
            ApplicationEventPublisher eventPublisher) {
        this(docsStorageService, documentRepository, properties, eventPublisher, DEFAULT_MAX_FILE_SIZE);
    }

    @Autowired
    public DocsUploadService(
            DocsStorageService docsStorageService,
            DocumentRepository documentRepository,
            DocumentStorageProperties properties,
            ApplicationEventPublisher eventPublisher,
            @Value("${spring.servlet.multipart.max-file-size:8MB}") DataSize maxFileSize) {
        this.docsStorageService = Objects.requireNonNull(docsStorageService, "docsStorageService must not be null");
        this.documentRepository = Objects.requireNonNull(documentRepository, "documentRepository must not be null");
        Objects.requireNonNull(properties, "properties must not be null");
        this.allowedMimeTypes = properties.allowedMimeTypes() == null
                ? Collections.emptySet()
                : properties.allowedMimeTypes().stream()
                        .filter(Objects::nonNull)
                        .map(type -> type.trim().toLowerCase(Locale.ROOT))
                        .filter(type -> !type.isEmpty())
                        .collect(Collectors.toUnmodifiableSet());
        this.eventPublisher = Objects.requireNonNull(eventPublisher, "eventPublisher must not be null");
        if (maxFileSize == null || maxFileSize.toBytes() <= 0) {
            throw new IllegalArgumentException("spring.servlet.multipart.max-file-size must be positive");
        }
        this.maxFileSizeBytes = maxFileSize.toBytes();
        this.tika = new Tika();
    }

    public DocumentMetadata uploadDocs(MultipartFile file, String ownerId, String ownerName) throws IOException {
        if (file == null || file.isEmpty() || file.getSize() <= 0) {
            throw new IllegalArgumentException("Uploaded file must not be empty");
        }
        if (file.getSize() > maxFileSizeBytes) {
            throw new IllegalArgumentException(
                    "Uploaded file exceeds maximum allowed size of " + maxFileSizeBytes + " bytes");
        }

        byte[] fileBytes = file.getBytes();
        if (fileBytes.length == 0) {
            throw new IllegalArgumentException("Uploaded file must not be empty");
        }
        if (fileBytes.length > maxFileSizeBytes) {
            throw new IllegalArgumentException(
                    "Uploaded file exceeds maximum allowed size of " + maxFileSizeBytes + " bytes");
        }

        String detectedMimeType = detectMimeType(fileBytes);
        if (!allowedMimeTypes.contains(detectedMimeType)) {
            log.warn("Rejected upload for supplier [{}]: detected MIME type [{}] is not allowed (client claimed [{}])",
                    ownerId, detectedMimeType, file.getContentType());
            throw new IllegalArgumentException("Unsupported or invalid file content type: " + detectedMimeType);
        }

        String sanitizedFilename = sanitizeOriginalFilename(file.getOriginalFilename());
        String storagePath;
        try (InputStream stream = new ByteArrayInputStream(fileBytes)) {
            storagePath = docsStorageService.storeDocs(stream, sanitizedFilename);
        }

        DocumentMetadata metadata = new DocumentMetadata(
                ObjectId.get(),
                sanitizedFilename,
                storagePath,
                detectedMimeType,
                ownerId,
                ownerName,
                fileBytes.length,
                Instant.now()
        );
        DocumentMetadata savedMetadata = documentRepository.save(metadata);

        Path storedFilePath = docsStorageService.resolvePath(storagePath);

        // Publish domain event to trigger asynchronous extraction in decoupled architecture
        log.info("Publishing DocumentUploadedEvent for docId: {}", savedMetadata.idd());
        eventPublisher.publishEvent(new DocumentUploadedEvent(
                savedMetadata.idd().toHexString(),
                savedMetadata.supplierId(),
                savedMetadata.supplierName(),
                savedMetadata.ogName(),
                storedFilePath
        ));

        return savedMetadata;
    }

    public void updateStatus(ObjectId docId, ExtractionStatus status) {
        documentRepository.findById(docId).ifPresent(existing -> {
            DocumentMetadata updated = existing.withStatus(status);
            documentRepository.save(updated);
        });
    }

    public void updateExtractedText(ObjectId docId, String extractedText, ExtractionStatus status) {
        documentRepository.findById(docId).ifPresent(existing -> {
            DocumentMetadata updated = existing.withExtractedText(extractedText, status);
            documentRepository.save(updated);
        });
    }

    public void markExtractionFailed(ObjectId docId, String safeErrorMessage) {
        documentRepository.findById(docId).ifPresent(existing -> {
            DocumentMetadata updated = existing.withFailure(safeErrorMessage);
            documentRepository.save(updated);
        });
    }

    public Page<DocumentMetadata> listSupplierDocuments(String supplierId, int page, int size) {
        int safePage = Math.max(0, page);
        int safeSize = Math.min(Math.max(1, size), 50);
        Pageable pageable = PageRequest.of(safePage, safeSize);
        return documentRepository.findBySupplierIdOrderBySentAtDesc(supplierId, pageable);
    }

    public Resource downloadDocs(ObjectId objectId) throws FileNotFoundException {
        DocumentMetadata metadata = documentRepository.findById(objectId)
                .orElseThrow(() -> new FileNotFoundException("Document metadata not found"));
        return docsStorageService.loadAsResource(metadata.uuid());
    }

    public DocumentMetadata getDocumentMetadata(ObjectId objectId) throws FileNotFoundException {
        return documentRepository.findById(objectId)
                .orElseThrow(() -> new FileNotFoundException("Requested file not found"));
    }

    public DocumentMetadata deleteSupplierDocument(ObjectId objectId, String supplierId) throws java.io.IOException {
        DocumentMetadata metadata = getDocumentMetadata(objectId);
        if (!java.util.Objects.equals(supplierId, metadata.supplierId())) {
            throw new SecurityException("You do not have access to this document");
        }
        docsStorageService.deleteDoc(metadata.uuid());
        documentRepository.deleteById(objectId);
        return metadata;
    }

    @Override
    public Optional<DocumentMetadata> findDocumentById(String documentId) {
        if (documentId == null || !ObjectId.isValid(documentId)) {
            return Optional.empty();
        }
        return documentRepository.findById(new ObjectId(documentId));
    }

    private String detectMimeType(byte[] fileBytes) throws IOException {
        try (TikaInputStream tikaStream = TikaInputStream.get(fileBytes)) {
            String detected = tika.detect(tikaStream);
            return detected == null ? "" : detected.trim().toLowerCase(Locale.ROOT);
        }
    }

    private String sanitizeOriginalFilename(String rawFilename) {
        if (rawFilename == null) {
            return "document";
        }
        String cleaned = rawFilename.replaceAll("[\\p{Cntrl}]", "");
        int lastSlash = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
        if (lastSlash >= 0) {
            cleaned = cleaned.substring(lastSlash + 1);
        }
        cleaned = cleaned.trim();
        if (cleaned.isEmpty() || ".".equals(cleaned) || "..".equals(cleaned)) {
            return "document";
        }
        return cleaned;
    }
}
